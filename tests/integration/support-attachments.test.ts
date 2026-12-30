/**
 * Task 12.2: support ticket attachments through the real routes, PostgREST
 * and Storage. (Every rule in detail: pgTAP 094.)
 *
 *   Neha owns "Bloom" and opens a ticket with a screenshot; Ravi owns
 *   another business. Kiran is a Support Admin who passed MFA and adds a
 *   file for the business and an internal one.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as adminContent } from "@/app/api/v1/admin/support/tickets/[id]/attachments/[attachmentId]/content/route";
import { POST as adminAdd } from "@/app/api/v1/admin/support/tickets/[id]/attachments/route";
import { POST as adminUploadUrl } from "@/app/api/v1/admin/support/tickets/[id]/attachments/upload-url/route";
import { GET as adminTicket } from "@/app/api/v1/admin/support/tickets/[id]/route";
import { GET as content } from "@/app/api/v1/support/tickets/[id]/attachments/[attachmentId]/content/route";
import { POST as add } from "@/app/api/v1/support/tickets/[id]/attachments/route";
import { POST as uploadUrl } from "@/app/api/v1/support/tickets/[id]/attachments/upload-url/route";
import { GET as getTicket, PATCH as patchTicket } from "@/app/api/v1/support/tickets/[id]/route";
import { POST as openTicket } from "@/app/api/v1/support/tickets/route";

import {
  INTEGRATION,
  adminClient,
  anonClient,
  call,
  createUser,
  createVerifiedPlatformAdmin,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");
const HTML = new TextEncoder().encode("<html><script>alert('not an image')</script></html>");

type Attachment = { id: string; name: string; authorName: string | null; isInternal: boolean };

describe.skipIf(!INTEGRATION)("support ticket attachments", () => {
  let neha: TestUser, ravi: TestUser, kiran: TestUser;
  let bloom: string, other: string, ticket: string, shot: string;

  const provision = async (user: TestUser, name: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(`attach-${name.toLowerCase()}`),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    return created.data;
  };
  const base = () => `/api/v1/support/tickets/${ticket}`;
  const adminBase = () => `/api/v1/admin/support/tickets/${ticket}`;
  const asNeha = () => ({ token: neha.token, tenantId: bloom, params: { id: ticket } });
  const asKiran = () => ({ token: kiran.token, params: { id: ticket } });

  /** Upload URL, then the bytes straight to Storage as the browser does; returns the path. */
  async function upload(
    handler: unknown,
    path: string,
    as: { token: string; tenantId?: string; params: Record<string, string> },
    bytes: Uint8Array,
    mime: string,
  ) {
    const prepared = await call(handler, path, {
      ...as,
      method: "POST",
      body: { mime, size: bytes.length },
    });
    expect(prepared.status).toBe(200);
    const {
      path: stored,
      token,
      bucket,
    } = prepared.json as {
      path: string;
      token: string;
      bucket: string;
    };
    const sent = await anonClient()
      .storage.from(bucket)
      .uploadToSignedUrl(stored, token, bytes, { contentType: mime });
    expect(sent.error).toBeNull();
    return stored;
  }

  beforeAll(async () => {
    [neha, ravi, kiran] = await Promise.all([
      createUser("neha-attach"),
      createUser("ravi-attach"),
      createVerifiedPlatformAdmin("kiran-attach", "support_admin"),
    ]);
    [bloom, other] = await Promise.all([provision(neha, "Bloom"), provision(ravi, "Other")]);
    const opened = await call(openTicket, "/api/v1/support/tickets", {
      token: neha.token,
      tenantId: bloom,
      method: "POST",
      body: { category: "technical", subject: "Calendar is blank", body: "See the screenshot." },
    });
    if (opened.status !== 201) throw new Error(JSON.stringify(opened.json));
    ticket = opened.json.id as string;
  }, 60_000);

  it("adds a screenshot from the business and lists it", async () => {
    const bad = await call(uploadUrl, `${base()}/attachments/upload-url`, {
      ...asNeha(),
      method: "POST",
      body: { mime: "image/svg+xml", size: 10 },
    });
    expect(bad.status).toBe(422);

    const path = await upload(
      uploadUrl,
      `${base()}/attachments/upload-url`,
      asNeha(),
      PNG,
      "image/png",
    );
    expect(path).toMatch(new RegExp(`^${bloom}/support/${ticket}/[0-9a-f-]{36}\\.png$`));
    const added = await call(add, `${base()}/attachments`, {
      ...asNeha(),
      method: "POST",
      body: { path, name: "blank calendar.png" },
    });
    expect(added.status).toBe(201);
    shot = added.json.id as string;
    const again = await call(add, `${base()}/attachments`, {
      ...asNeha(),
      method: "POST",
      body: { path },
    });
    expect(again.json.id).toBe(shot);

    const seen = await call(getTicket, base(), asNeha());
    expect(seen.json.attachments).toMatchObject([
      { id: shot, name: "blank calendar.png", mime: "image/png", sizeBytes: PNG.length },
    ]);
  });

  it("deletes an upload whose content isn't what its type says", async () => {
    const path = await upload(
      uploadUrl,
      `${base()}/attachments/upload-url`,
      asNeha(),
      HTML,
      "image/png",
    );
    const added = await call(add, `${base()}/attachments`, {
      ...asNeha(),
      method: "POST",
      body: { path },
    });
    expect(added.status).toBe(422);
    const { data } = await adminClient()
      .storage.from("tenant-files")
      .list(`${bloom}/support/${ticket}`);
    expect(data?.map((o) => `${bloom}/support/${ticket}/${o.name}`)).not.toContain(path);
  });

  it("downloads through a short-lived signed URL, only for those who see the ticket", async () => {
    const link = await call(content, `${base()}/attachments/${shot}/content?download=1`, {
      ...asNeha(),
      params: { id: ticket, attachmentId: shot },
    });
    expect(link.status).toBe(302);
    const location = link.headers.get("location") ?? "";
    expect(location).toContain("/storage/v1/object/sign/tenant-files/");
    const file = await fetch(location);
    expect(file.status).toBe(200);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(PNG);

    const elsewhere = await call(content, `${base()}/attachments/${shot}/content`, {
      token: ravi.token,
      tenantId: other,
      params: { id: ticket, attachmentId: shot },
    });
    expect(elsewhere.status).toBe(404);

    // Members can't reach the support folder with their own session.
    const direct = await userClient(neha.token)
      .storage.from("tenant-files")
      .download(location.split("/tenant-files/")[1]?.split("?")[0] ?? "");
    expect(direct.error).not.toBeNull();
  });

  it("lets support add files, internal ones hidden from the business", async () => {
    const log = await upload(
      adminUploadUrl,
      `${adminBase()}/attachments/upload-url`,
      asKiran(),
      PDF,
      "application/pdf",
    );
    const internal = await call(adminAdd, `${adminBase()}/attachments`, {
      ...asKiran(),
      method: "POST",
      body: { path: log, name: "server log.pdf", internal: true },
    });
    expect(internal.status).toBe(201);
    const fix = await upload(
      adminUploadUrl,
      `${adminBase()}/attachments/upload-url`,
      asKiran(),
      PNG,
      "image/png",
    );
    expect(
      (
        await call(adminAdd, `${adminBase()}/attachments`, {
          ...asKiran(),
          method: "POST",
          body: { path: fix, name: "fixed.png" },
        })
      ).status,
    ).toBe(201);

    const support = await call(adminTicket, adminBase(), asKiran());
    expect((support.json.attachments as Attachment[]).map((a) => a.name)).toEqual([
      "blank calendar.png",
      "server log.pdf",
      "fixed.png",
    ]);
    const business = (await call(getTicket, base(), asNeha())).json.attachments as Attachment[];
    expect(business.map((a) => a.name)).toEqual(["blank calendar.png", "fixed.png"]);
    expect(business[1]?.authorName).toBe("MakerZone support");

    const internalId = internal.json.id as string;
    expect(
      (
        await call(content, `${base()}/attachments/${internalId}/content`, {
          ...asNeha(),
          params: { id: ticket, attachmentId: internalId },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(adminContent, `${adminBase()}/attachments/${internalId}/content`, {
          ...asKiran(),
          params: { id: ticket, attachmentId: internalId },
        })
      ).status,
    ).toBe(302);
  });

  it("takes no files on a closed ticket", async () => {
    const closed = await call(patchTicket, base(), {
      ...asNeha(),
      method: "PATCH",
      body: { status: "closed" },
    });
    expect(closed.status).toBe(204);
    const refused = await call(uploadUrl, `${base()}/attachments/upload-url`, {
      ...asNeha(),
      method: "POST",
      body: { mime: "image/png", size: 10 },
    });
    expect(refused.status).toBe(409);
  });
});
