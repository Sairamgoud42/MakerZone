/** Support ticket attachments: upload, check and link (Task 12.2). */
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

import {
  addAttachment,
  adminAddAttachment,
  adminAttachmentLink,
  adminPrepareAttachment,
  attachmentLink,
  prepareAttachment,
} from "./attachments";

vi.mock("@/services/storage", () => ({
  TENANT_BUCKET: "tenant-files",
  DOWNLOAD_URL_SECONDS: 300,
  createSignedUploadUrl: vi.fn(),
  createSignedDownloadUrl: vi.fn(),
  readObjectStart: vi.fn(),
  removeObjects: vi.fn(),
}));

const T = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const K = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";
const A = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a03";
const PATH = `${T}/support/${K}/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.png`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const PDF = new TextEncoder().encode("%PDF-1.7\n%âãÏÓ");

const client = (reply: { data?: unknown; error?: unknown } = {}) => {
  const rpc = vi.fn().mockResolvedValue({ data: reply.data ?? null, error: reply.error ?? null });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};
const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

beforeEach(() => {
  vi.mocked(createSignedUploadUrl).mockResolvedValue({ url: "https://s/upload?t=1", token: "t" });
  vi.mocked(createSignedDownloadUrl).mockResolvedValue("https://s/sign/x?token=d");
  vi.mocked(readObjectStart).mockResolvedValue(PNG);
  vi.mocked(removeObjects).mockResolvedValue();
});

describe("prepareAttachment", () => {
  it("signs an upload URL for the path the database picked", async () => {
    const c = client({ data: { path: PATH, max_bytes: 10485760 } });
    expect(await prepareAttachment(c.client, T, K, { mime: "image/png", size: 2048 })).toEqual({
      path: PATH,
      uploadUrl: "https://s/upload?t=1",
      token: "t",
      bucket: "tenant-files",
      maxBytes: 10485760,
    });
    expect(c.rpc).toHaveBeenCalledWith("prepare_support_attachment", {
      p_tenant_id: T,
      p_ticket_id: K,
      p_data: { mime: "image/png", size: 2048 },
    });
    expect(createSignedUploadUrl).toHaveBeenCalledWith("tenant-files", PATH);
  });

  it("explains a refusal: too many files, a closed ticket", async () => {
    await rejectsWith(
      prepareAttachment(
        client({ error: { code: "22023", message: "file: a ticket takes at most 20 files" } })
          .client,
        T,
        K,
        { mime: "image/png", size: 1 },
      ),
      (e) => e.code === "VALIDATION_FAILED",
    );
    await rejectsWith(
      prepareAttachment(
        client({ error: { code: "MZ031", message: "this ticket is closed; open a new one" } })
          .client,
        T,
        K,
        { mime: "image/png", size: 1 },
      ),
      (e) => e.code === "CONFLICT",
    );
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });
});

describe("addAttachment", () => {
  it("checks the first bytes, then records it", async () => {
    const c = client({ data: A });
    expect(await addAttachment(c.client, T, K, { path: PATH, name: "shot.png" })).toBe(A);
    expect(readObjectStart).toHaveBeenCalledWith("tenant-files", PATH);
    expect(c.rpc).toHaveBeenCalledWith("add_support_attachment", {
      p_tenant_id: T,
      p_ticket_id: K,
      p_data: { path: PATH, name: "shot.png" },
    });
  });

  it("refuses a path outside the ticket's folder without reading it", async () => {
    const c = client({ data: A });
    const other = PATH.replace(K, A);
    await rejectsWith(
      addAttachment(c.client, T, K, { path: other }),
      (e) => e.code === "VALIDATION_FAILED",
    );
    expect(readObjectStart).not.toHaveBeenCalled();
    expect(c.rpc).not.toHaveBeenCalled();
  });

  it("asks for the upload again when there is none", async () => {
    vi.mocked(readObjectStart).mockResolvedValue(null);
    await rejectsWith(
      addAttachment(client().client, T, K, { path: PATH }),
      (e) => e.code === "NOT_FOUND",
    );
  });

  it("deletes a file whose content isn't what its name says", async () => {
    vi.mocked(readObjectStart).mockResolvedValue(PDF);
    const c = client({ data: A });
    await rejectsWith(
      addAttachment(c.client, T, K, { path: PATH }),
      (e) => e.code === "VALIDATION_FAILED",
    );
    expect(removeObjects).toHaveBeenCalledWith("tenant-files", [PATH]);
    expect(c.rpc).not.toHaveBeenCalled();
  });
});

describe("attachmentLink", () => {
  it("makes a 5-minute link, saved under its name on download", async () => {
    const c = client({ data: { path: PATH, mime: "image/png", name: "shot.png" } });
    const link = await attachmentLink(c.client, T, K, A, { download: true });
    expect(link.url).toBe("https://s/sign/x?token=d");
    expect(Date.parse(link.expiresAt) - Date.now()).toBeGreaterThan(290_000);
    expect(c.rpc).toHaveBeenCalledWith("support_attachment_file", {
      p_tenant_id: T,
      p_ticket_id: K,
      p_attachment_id: A,
    });
    expect(createSignedDownloadUrl).toHaveBeenCalledWith("tenant-files", PATH, {
      downloadName: "shot.png",
    });
  });

  it("is not found when the caller may not see it", async () => {
    await rejectsWith(
      attachmentLink(
        client({ error: { code: "P0002", message: "file not found" } }).client,
        T,
        K,
        A,
      ),
      (e) => e.code === "NOT_FOUND",
    );
    expect(createSignedDownloadUrl).not.toHaveBeenCalled();
  });
});

describe("for platform support", () => {
  it("prepares, adds an internal file and links any", async () => {
    const c = client({ data: { path: PATH, max_bytes: 10485760 } });
    await adminPrepareAttachment(c.client, K, { mime: "image/png", size: 5 });
    expect(c.rpc).toHaveBeenLastCalledWith("admin_prepare_support_attachment", {
      p_ticket_id: K,
      p_data: { mime: "image/png", size: 5 },
    });

    c.rpc.mockResolvedValue({ data: A, error: null });
    expect(
      await adminAddAttachment(c.client, K, { path: PATH, name: "log.png", internal: true }),
    ).toBe(A);
    expect(c.rpc).toHaveBeenLastCalledWith("admin_add_support_attachment", {
      p_ticket_id: K,
      p_data: { path: PATH, internal: true, name: "log.png" },
    });

    c.rpc.mockResolvedValue({
      data: { path: PATH, mime: "image/png", name: "log.png" },
      error: null,
    });
    await adminAttachmentLink(c.client, K, A);
    expect(c.rpc).toHaveBeenLastCalledWith("admin_support_attachment_file", {
      p_ticket_id: K,
      p_attachment_id: A,
    });
    expect(createSignedDownloadUrl).toHaveBeenLastCalledWith("tenant-files", PATH, {
      downloadName: undefined,
    });
  });

  it("still checks the folder is the ticket's", async () => {
    const c = client({ data: A });
    await rejectsWith(
      adminAddAttachment(c.client, K, { path: PATH.replace(K, A), internal: false }),
      (e) => e.code === "VALIDATION_FAILED",
    );
    expect(c.rpc).not.toHaveBeenCalled();
  });
});
