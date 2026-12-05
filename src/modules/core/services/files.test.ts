import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import {
  createSignedDownloadUrl,
  createSignedUploadUrl,
  readObjectStart,
  removeObjects,
} from "@/services/storage";
import type { Database } from "@/types/database";

import { getFileLink, prepareUpload, registerUpload } from "./files";

vi.mock("@/services/storage", () => ({
  TENANT_BUCKET: "tenant-files",
  DOWNLOAD_URL_SECONDS: 300,
  createSignedUploadUrl: vi.fn(),
  createSignedDownloadUrl: vi.fn(),
  readObjectStart: vi.fn(),
  removeObjects: vi.fn(),
}));

const TENANT = "0f8fad5b-d9cb-469f-a165-70867728950e";
const CUSTOMER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const PATH = `${TENANT}/core/customers/${CUSTOMER}/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.pdf`;
const PDF = new TextEncoder().encode("%PDF-1.7\n%âãÏÓ");

const row = {
  id: "f-1",
  purpose: "customer_document",
  entity_type: "customer",
  entity_id: CUSTOMER,
  original_name: "Aadhaar.pdf",
  mime: "application/pdf",
  size_bytes: 2048,
  created_at: "2026-12-04T05:00:00Z",
  uploaded_by: "u-1",
  bucket: "tenant-files",
  path: PATH,
};

function client({
  rpc = { data: null as unknown, error: null as unknown },
  file = row as unknown,
} = {}) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: file, error: null }),
  };
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return {
    rpc: rpcFn,
    client: { rpc: rpcFn, from: vi.fn(() => query) } as unknown as SupabaseClient<Database>,
  };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

const register = (c: ReturnType<typeof client>, path = PATH) =>
  registerUpload(c.client, TENANT, {
    purpose: "customer_document",
    entityId: CUSTOMER,
    path,
    name: "Aadhaar.pdf",
  });

beforeEach(() => {
  vi.mocked(createSignedUploadUrl).mockResolvedValue({
    url: "https://s/upload?token=t",
    token: "t",
  });
  vi.mocked(createSignedDownloadUrl).mockResolvedValue("https://s/sign/x?token=d");
  vi.mocked(readObjectStart).mockResolvedValue(PDF);
  vi.mocked(removeObjects).mockResolvedValue();
});

describe("prepareUpload", () => {
  it("signs an upload URL for the path the database chose", async () => {
    const c = client({ rpc: { data: { path: PATH, max_bytes: 10485760 }, error: null } });
    const ticket = await prepareUpload(c.client, TENANT, {
      purpose: "customer_document",
      entityId: CUSTOMER,
      mime: "application/pdf",
      size: 2048,
    });
    expect(c.rpc).toHaveBeenCalledWith("prepare_file_upload", {
      p_tenant_id: TENANT,
      p_data: {
        purpose: "customer_document",
        entity_id: CUSTOMER,
        mime: "application/pdf",
        size: 2048,
      },
    });
    expect(createSignedUploadUrl).toHaveBeenCalledWith("tenant-files", PATH);
    expect(ticket).toEqual({
      path: PATH,
      uploadUrl: "https://s/upload?token=t",
      token: "t",
      bucket: "tenant-files",
      maxBytes: 10485760,
    });
  });

  it("explains a refusal and signs nothing", async () => {
    const c = client({
      rpc: { data: null, error: { code: "22023", message: "use a PDF, PNG, JPEG or WebP file" } },
    });
    await rejectsWith(
      prepareUpload(c.client, TENANT, {
        purpose: "customer_document",
        entityId: CUSTOMER,
        mime: "image/svg+xml",
        size: 10,
      }),
      (e) => e.code === "VALIDATION_FAILED" && e.message === "Use a PDF, PNG, JPEG or WebP file.",
    );
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });
});

describe("registerUpload", () => {
  it("records an upload whose content is what it claims", async () => {
    const c = client({ rpc: { data: "f-1", error: null } });
    const file = await register(c);
    expect(readObjectStart).toHaveBeenCalledWith("tenant-files", PATH);
    expect(c.rpc).toHaveBeenCalledWith("register_file", {
      p_tenant_id: TENANT,
      p_data: {
        purpose: "customer_document",
        entity_id: CUSTOMER,
        path: PATH,
        name: "Aadhaar.pdf",
      },
    });
    expect(file).toEqual({
      id: "f-1",
      purpose: "customer_document",
      entityType: "customer",
      entityId: CUSTOMER,
      name: "Aadhaar.pdf",
      mime: "application/pdf",
      sizeBytes: 2048,
      createdAt: "2026-12-04T05:00:00Z",
      uploadedBy: "u-1",
    });
  });

  it("never touches storage for a path outside this business and record", async () => {
    const c = client();
    await rejectsWith(
      register(c, PATH.replace(TENANT, CUSTOMER)),
      (e) => e.code === "VALIDATION_FAILED",
    );
    expect(readObjectStart).not.toHaveBeenCalled();
    expect(removeObjects).not.toHaveBeenCalled();
    expect(c.rpc).not.toHaveBeenCalled();
  });

  it("is NOT_FOUND when nothing was uploaded", async () => {
    vi.mocked(readObjectStart).mockResolvedValue(null);
    await rejectsWith(register(client()), (e) => e.code === "NOT_FOUND");
  });

  it("deletes an upload that no longer fits the plan's storage", async () => {
    const c = client({
      rpc: {
        data: null,
        error: {
          code: "MZ016",
          message: "your plan allows 1 GB of file storage",
          details: '{"metric" : "storage_bytes", "limit" : 1073741824, "used" : 1073000000}',
        },
      },
    });
    await rejectsWith(
      register(c),
      (e) =>
        e.code === "QUOTA_EXCEEDED" &&
        e.message ===
          "Your plan allows 1 GB of file storage. Remove files you no longer need, or upgrade.",
    );
    expect(removeObjects).toHaveBeenCalledWith("tenant-files", [PATH]);
  });

  it.each([
    ["HTML named .pdf", new TextEncoder().encode("<html><script>alert(1)")],
    ["a PNG named .pdf", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  ])("deletes %s and records nothing", async (_, start) => {
    vi.mocked(readObjectStart).mockResolvedValue(start);
    const c = client();
    await rejectsWith(
      register(c),
      (e) =>
        e.code === "VALIDATION_FAILED" &&
        e.message ===
          "The file's content isn't a PDF, PNG, JPEG or WebP file. Use a PDF, PNG, JPEG or WebP file.",
    );
    expect(removeObjects).toHaveBeenCalledWith("tenant-files", [PATH]);
    expect(c.rpc).not.toHaveBeenCalled();
  });
});

describe("getFileLink", () => {
  it("signs a short link, saved under the file's name when downloading", async () => {
    const link = await getFileLink(client().client, TENANT, "f-1", { download: true });
    expect(createSignedDownloadUrl).toHaveBeenCalledWith("tenant-files", PATH, {
      downloadName: "Aadhaar.pdf",
    });
    expect(link.url).toBe("https://s/sign/x?token=d");
    expect(Date.parse(link.expiresAt) - Date.now()).toBeGreaterThan(290_000);
  });

  it("is NOT_FOUND for a file the caller can't see", async () => {
    await rejectsWith(
      getFileLink(client({ file: null }).client, TENANT, "f-1"),
      (e) => e.code === "NOT_FOUND",
    );
    expect(createSignedDownloadUrl).not.toHaveBeenCalled();
  });
});
