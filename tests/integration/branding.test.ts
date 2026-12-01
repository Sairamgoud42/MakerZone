/**
 * Task 5.9: logo upload through real Storage, the API and PostgREST.
 *
 *   Wren owns "Moss"; Yash owns another business.
 *   Images go straight from the "browser" (a user client) into tenant-files,
 *   then PUT /api/v1/branding/logo attaches them.
 */
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { DELETE as deleteImage, PUT as putImage } from "@/app/api/v1/branding/[kind]/route";
import { GET as getBranding, PATCH as patchBranding } from "@/app/api/v1/branding/route";
import { BRANDING_BUCKET, brandingFilePath } from "@/modules/tenants";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

// A 1×1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

describe.skipIf(!INTEGRATION)("branding", () => {
  let wren: TestUser, yash: TestUser;
  let moss: string;

  async function upload(token: string, tenantId: string, type: string, body: Buffer) {
    const path = brandingFilePath(tenantId, "logo", "image/png", randomUUID());
    const { error } = await userClient(token)
      .storage.from(BRANDING_BUCKET)
      .upload(path, body, { contentType: type });
    if (error) throw error;
    return path;
  }

  beforeAll(async () => {
    [wren, yash] = await Promise.all([createUser("wren"), createUser("yash")]);
    const created = await userClient(wren.token).rpc("provision_tenant", {
      p_slug: slug("moss"),
      p_legal_name: "Moss",
      p_display_name: "Moss",
      p_business_type: "spa",
    });
    if (created.error) throw created.error;
    moss = created.data;
    await userClient(yash.token).rpc("provision_tenant", {
      p_slug: slug("yash"),
      p_legal_name: "Yash",
      p_display_name: "Yash",
      p_business_type: "retail",
    });
  });

  it("saves colours, sender name and footer", async () => {
    const res = await call(patchBranding, "/api/v1/branding", {
      method: "PATCH",
      token: wren.token,
      tenantId: moss,
      body: {
        appName: "Moss Spa",
        primaryColour: "#0F766E",
        secondaryColour: "",
        theme: "light",
        emailFromName: "Moss Spa",
        invoiceFooter: "Thank you!",
      },
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      appName: "Moss Spa",
      primaryColour: "#0f766e",
      secondaryColour: null,
      emailFromName: "Moss Spa",
      invoiceFooter: "Thank you!",
      logo: null,
    });
  });

  it("attaches an uploaded logo and serves it through a signed URL", async () => {
    const path = await upload(wren.token, moss, "image/png", PNG);
    const res = await call(putImage, "/api/v1/branding/logo", {
      method: "PUT",
      token: wren.token,
      tenantId: moss,
      params: { kind: "logo" },
      body: { path },
    });
    expect(res.status).toBe(200);
    const logo = res.json.logo as { path: string; mime: string; sizeBytes: number; url: string };
    expect(logo).toMatchObject({ path, mime: "image/png", sizeBytes: PNG.length });

    const image = await fetch(logo.url);
    expect(image.status).toBe(200);
    expect(Buffer.from(await image.arrayBuffer()).equals(PNG)).toBe(true);
  });

  it("refuses an image stored as SVG, whatever the file is called", async () => {
    const path = await upload(
      wren.token,
      moss,
      "image/svg+xml",
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    );
    const res = await call(putImage, "/api/v1/branding/logo", {
      method: "PUT",
      token: wren.token,
      tenantId: moss,
      params: { kind: "logo" },
      body: { path },
    });
    expect(res.status).toBe(422);
  });

  it("does not let another business attach or remove the logo", async () => {
    const path = await upload(yash.token, moss, "image/png", PNG).catch(() => null);
    // Storage itself keeps Yash out of Moss's folder.
    expect(path).toBeNull();

    const res = await call(deleteImage, "/api/v1/branding/logo", {
      method: "DELETE",
      token: yash.token,
      tenantId: moss,
      params: { kind: "logo" },
    });
    expect(res.status).toBe(403);
  });

  it("removes the logo", async () => {
    const res = await call(deleteImage, "/api/v1/branding/logo", {
      method: "DELETE",
      token: wren.token,
      tenantId: moss,
      params: { kind: "logo" },
    });
    expect(res.status).toBe(204);
    const after = await call(getBranding, "/api/v1/branding", {
      token: wren.token,
      tenantId: moss,
    });
    expect(after.json.logo).toBeNull();
  });
});
