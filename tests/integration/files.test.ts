/**
 * Task 6.11: file uploads through the real API, PostgREST and Storage.
 *
 *   Lee owns "Birch" with a customer; Jo owns another business. A document
 *   goes: upload URL → bytes straight to Storage (supabase-js, as the app
 *   does) → recorded after its content is checked → listed → read through a
 *   signed URL → removed.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getContent } from "@/app/api/v1/files/[id]/content/route";
import { DELETE as deleteFile } from "@/app/api/v1/files/[id]/route";
import { GET as getSignedUrl } from "@/app/api/v1/files/[id]/signed-url/route";
import { GET as listFiles, POST as registerFile } from "@/app/api/v1/files/route";
import { POST as uploadUrl } from "@/app/api/v1/files/upload-url/route";
import { POST as postCustomer } from "@/app/api/v1/customers/route";

import {
  INTEGRATION,
  adminClient,
  anonClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");
const HTML = new TextEncoder().encode("<html><script>alert('not a pdf')</script></html>");

describe.skipIf(!INTEGRATION)("files", () => {
  let lee: TestUser, jo: TestUser;
  let birch: string, customer: string, fileId: string, filePath: string;

  beforeAll(async () => {
    [lee, jo] = await Promise.all([createUser("lee"), createUser("jo")]);
    const created = await userClient(lee.token).rpc("provision_tenant", {
      p_slug: slug("birch"),
      p_legal_name: "Birch",
      p_display_name: "Birch",
      p_business_type: "clinic",
    });
    if (created.error) throw created.error;
    birch = created.data;
    const res = await call(postCustomer, "/api/v1/customers", {
      token: lee.token,
      tenantId: birch,
      method: "POST",
      body: { fullName: "Asha Rao" },
    });
    if (res.status !== 201) throw new Error(JSON.stringify(res.json));
    customer = res.json.id as string;
    await userClient(jo.token).rpc("provision_tenant", {
      p_slug: slug("jo-files"),
      p_legal_name: "Jo",
      p_display_name: "Jo",
      p_business_type: "salon",
    });
  });

  const as = (user: TestUser) => ({ token: user.token, tenantId: birch });

  /** Upload URL, then the bytes to Storage with the given type; returns the path. */
  async function upload(bytes: Uint8Array, mime = "application/pdf") {
    const ticket = await call(uploadUrl, "/api/v1/files/upload-url", {
      ...as(lee),
      method: "POST",
      body: { purpose: "customer_document", entityId: customer, mime, size: bytes.length },
    });
    expect(ticket.status).toBe(200);
    const { path, token, bucket } = ticket.json as { path: string; token: string; bucket: string };
    const sent = await anonClient()
      .storage.from(bucket)
      .uploadToSignedUrl(path, token, bytes, { contentType: mime });
    expect(sent.error).toBeNull();
    return path;
  }

  it("uploads a document and records it", async () => {
    filePath = await upload(PDF);
    expect(filePath).toMatch(
      new RegExp(`^${birch}/core/customers/${customer}/[0-9a-f-]{36}\\.pdf$`),
    );
    const res = await call(registerFile, "/api/v1/files", {
      ...as(lee),
      method: "POST",
      body: {
        purpose: "customer_document",
        entityId: customer,
        path: filePath,
        name: "Aadhaar.pdf",
      },
    });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({
      name: "Aadhaar.pdf",
      mime: "application/pdf",
      sizeBytes: PDF.length,
      entityId: customer,
    });
    fileId = res.json.id as string;

    const list = await call(
      listFiles,
      `/api/v1/files?purpose=customer_document&entityId=${customer}`,
      as(lee),
    );
    expect(list.status).toBe(200);
    expect((list.json as unknown as { id: string }[]).map((f) => f.id)).toEqual([fileId]);
  });

  it("gives the file back through a short-lived signed URL", async () => {
    const res = await call(getSignedUrl, `/api/v1/files/${fileId}/signed-url?download=1`, {
      ...as(lee),
      params: { id: fileId },
    });
    expect(res.status).toBe(200);
    const download = await fetch(res.json.url as string);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toMatch(/attachment.*Aadhaar\.pdf/);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(PDF);

    const redirect = await call(getContent, `/api/v1/files/${fileId}/content`, {
      ...as(lee),
      params: { id: fileId },
    });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toContain("/storage/v1/object/sign/tenant-files/");
  });

  it("deletes an upload whose content isn't what it claims", async () => {
    const path = await upload(HTML, "application/pdf");
    const res = await call(registerFile, "/api/v1/files", {
      ...as(lee),
      method: "POST",
      body: { purpose: "customer_document", entityId: customer, path, name: "invoice.pdf" },
    });
    expect(res.status).toBe(422);
    const left = await adminClient().storage.from("tenant-files").download(path);
    expect(left.data).toBeNull();
  });

  it("keeps documents out of reach of the member's own session", async () => {
    const read = await userClient(lee.token).storage.from("tenant-files").download(filePath);
    expect(read.data).toBeNull();
    const write = await userClient(lee.token)
      .storage.from("tenant-files")
      .upload(`${birch}/core/customers/${customer}/direct.pdf`, PDF, {
        contentType: "application/pdf",
      });
    expect(write.error).not.toBeNull();
  });

  it("keeps files inside the business", async () => {
    const list = await call(
      listFiles,
      `/api/v1/files?purpose=customer_document&entityId=${customer}`,
      as(jo),
    );
    expect(list.status).toBe(403);
    const link = await call(getSignedUrl, `/api/v1/files/${fileId}/signed-url`, {
      token: jo.token,
      params: { id: fileId },
    });
    expect(link.status).toBe(404);
  });

  it("removes a document", async () => {
    const res = await call(deleteFile, `/api/v1/files/${fileId}`, {
      ...as(lee),
      method: "DELETE",
      params: { id: fileId },
    });
    expect(res.status).toBe(204);
    const list = await call(
      listFiles,
      `/api/v1/files?purpose=customer_document&entityId=${customer}`,
      as(lee),
    );
    expect(list.json).toEqual([]);
  });
});
