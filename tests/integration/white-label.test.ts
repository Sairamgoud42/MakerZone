/**
 * Task 12.5: white label through real Storage, PostgREST and the database.
 *
 *   Wren owns "Fern"; Yash owns another business.
 *   A logo attached by Wren is served publicly at /api/branding/<slug>/logo,
 *   named by the version on the public site. The Send Email Hook (signed,
 *   sendEmail mocked) brands a reset email naming Fern for Wren, not for Yash.
 */
import { createHmac, randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getImage } from "@/app/api/branding/[slug]/[kind]/route";
import { POST as sendEmailHook } from "@/app/api/hooks/auth/send-email/route";
import { PUT as putImage } from "@/app/api/v1/branding/[kind]/route";
import { BRANDING_BUCKET, brandingFilePath } from "@/modules/tenants";
import { findSiteBySlug } from "@/modules/tenants/server";
import { sendEmail } from "@/services/email";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

const hook = vi.hoisted(() => ({ key: Buffer.from("integration send email hook key") }));
vi.mock("@/lib/env/server", async (original) => {
  const actual = await original<typeof import("@/lib/env/server")>();
  return {
    serverEnv: {
      ...actual.serverEnv,
      SUPABASE_AUTH_EMAIL_HOOK_SECRET: `v1,whsec_${hook.key.toString("base64")}`,
    },
  };
});
vi.mock("@/services/email", async (original) => ({
  ...(await original<typeof import("@/services/email")>()),
  sendEmail: vi.fn(),
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

// A 1×1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

function image(siteSlug: string, kind: string, version?: string) {
  const query = version ? `?v=${version}` : "";
  return getImage(new Request(`http://localhost:3000/api/branding/${siteSlug}/${kind}${query}`), {
    params: Promise.resolve({ slug: siteSlug, kind }),
  });
}

function signedHook(body: string) {
  const id = `msg_${randomUUID()}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", hook.key)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return sendEmailHook(
    new Request("http://localhost:3000/api/hooks/auth/send-email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": id,
        "webhook-timestamp": timestamp,
        "webhook-signature": `v1,${signature}`,
      },
      body,
    }),
    undefined,
  );
}

const resetFor = (user: TestUser, business: string) =>
  JSON.stringify({
    user: { id: user.id, email: user.email },
    email_data: {
      email_action_type: "recovery",
      token: "123456",
      token_hash: "pkce_integration",
      redirect_to: `http://localhost:3000/auth/confirm?next=/reset-password&business=${business}`,
      site_url: "http://localhost:3000",
      token_new: "",
      token_hash_new: "",
    },
  });

describe.skipIf(!INTEGRATION)("white label", () => {
  let wren: TestUser, yash: TestUser;
  let fern: string;
  const fernSlug = slug("fern");

  beforeAll(async () => {
    [wren, yash] = await Promise.all([createUser("wren-wl"), createUser("yash-wl")]);
    const created = await userClient(wren.token).rpc("provision_tenant", {
      p_slug: fernSlug,
      p_legal_name: "Fern",
      p_display_name: "Fern",
      p_business_type: "spa",
    });
    if (created.error) throw created.error;
    fern = created.data;
    await userClient(yash.token).rpc("provision_tenant", {
      p_slug: slug("yash-wl"),
      p_legal_name: "Yash",
      p_display_name: "Yash",
      p_business_type: "retail",
    });
  });

  it("has no logo to serve before one is attached", async () => {
    expect((await image(fernSlug, "logo")).status).toBe(404);
  });

  it("serves the attached logo publicly, cached long under its current version", async () => {
    const path = brandingFilePath(fern, "logo", "image/png", randomUUID());
    const uploaded = await userClient(wren.token)
      .storage.from(BRANDING_BUCKET)
      .upload(path, PNG, { contentType: "image/png" });
    if (uploaded.error) throw uploaded.error;
    const attached = await call(putImage, "/api/v1/branding/logo", {
      method: "PUT",
      token: wren.token,
      tenantId: fern,
      params: { kind: "logo" },
      body: { path },
    });
    expect(attached.status).toBe(200);

    // The public site names the version (straight from the database: no cache yet).
    const site = await findSiteBySlug(fernSlug);
    expect(site?.logoVersion).toMatch(/^[0-9a-f]{12}$/);

    const res = await image(fernSlug, "logo", site!.logoVersion!);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);

    expect((await image(fernSlug, "logo", "stale")).headers.get("cache-control")).toBe(
      "public, max-age=300",
    );
    expect((await image(fernSlug, "favicon")).status).toBe(404);
    expect((await image("no-such-business-wl", "logo")).status).toBe(404);
  });

  it("brands a reset email naming the business for its owner", async () => {
    vi.mocked(sendEmail).mockReset().mockResolvedValue({ id: "em_1" });
    const res = await signedHook(resetFor(wren, fernSlug));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
    const sent = vi.mocked(sendEmail).mock.calls[0]![0];
    expect(sent.to).toBe(wren.email);
    expect(sent.fromName).toBe("Fern");
    expect(sent.html).toContain(`/api/branding/${fernSlug}/logo?v=`);
    expect(sent.text).toContain("/auth/v1/verify?token=pkce_integration&type=recovery");
  });

  it("does not brand it for someone outside the business", async () => {
    vi.mocked(sendEmail).mockReset().mockResolvedValue({ id: "em_2" });
    expect((await signedHook(resetFor(yash, fernSlug))).status).toBe(200);
    const sent = vi.mocked(sendEmail).mock.calls[0]![0];
    expect(sent.fromName).toBeUndefined();
    expect(sent.html).not.toContain("Fern");
    expect(sent.html).toContain("MakerZone");
  });

  it("refuses an unsigned call", async () => {
    vi.mocked(sendEmail).mockReset();
    const res = await sendEmailHook(
      new Request("http://localhost:3000/api/hooks/auth/send-email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: resetFor(wren, fernSlug),
      }),
      undefined,
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { http_code: 401 } });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
