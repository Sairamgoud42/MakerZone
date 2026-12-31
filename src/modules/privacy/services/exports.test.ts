import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { dataExportPartLink, exportError, listDataExports, requestDataExport } from "./exports";

const createSignedDownloadUrl = vi.hoisted(() => vi.fn());
vi.mock("@/services/storage", () => ({
  DATA_EXPORT_BUCKET: "data-exports",
  createSignedDownloadUrl,
}));

const client = (reply: { data?: unknown; error?: unknown }) => {
  const rpc = vi.fn().mockResolvedValue({ data: reply.data ?? null, error: reply.error ?? null });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const TENANT = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const ID = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";

const READY = {
  id: ID,
  status: "ready",
  requested_at: "2027-01-17T09:00:00+00:00",
  requested_by: "Asha",
  completed_at: "2027-01-17T09:01:00+00:00",
  expires_at: "2027-01-24T09:01:00+00:00",
  parts: [
    { number: 1, size_bytes: 1000 },
    { number: 2, size_bytes: 500 },
  ],
  summary: { tables: 12, rows: 3400, files: 20, missing_files: 1, bytes: 1500 },
  error: null,
};

describe("data export services", () => {
  it("asks for an export", async () => {
    const { rpc, client: c } = client({ data: ID });
    await expect(requestDataExport(c, TENANT)).resolves.toBe(ID);
    expect(rpc).toHaveBeenCalledWith("request_data_export", { p_tenant_id: TENANT });
  });

  it("lists exports in camelCase", async () => {
    const waiting = {
      ...READY,
      id: "w",
      status: "processing",
      completed_at: null,
      expires_at: null,
      parts: [],
      summary: {},
    };
    const { client: c } = client({ data: [waiting, READY] });
    const [first, second] = await listDataExports(c, TENANT);
    expect(first).toMatchObject({ id: "w", status: "processing", parts: [], summary: null });
    expect(second).toEqual({
      id: ID,
      status: "ready",
      requestedAt: READY.requested_at,
      requestedBy: "Asha",
      completedAt: READY.completed_at,
      expiresAt: READY.expires_at,
      parts: [
        { number: 1, sizeBytes: 1000 },
        { number: 2, sizeBytes: 500 },
      ],
      summary: { tables: 12, rows: 3400, files: 20, missingFiles: 1, bytes: 1500 },
      error: null,
    });
  });

  it("signs a short link to a part, named after the business", async () => {
    createSignedDownloadUrl.mockResolvedValue("https://storage.example/signed");
    const { rpc, client: c } = client({
      data: {
        path: `${TENANT}/${ID}/part-2.zip`,
        size_bytes: 500,
        parts: 2,
        requested_at: "2027-01-17T09:00:00+00:00",
      },
    });
    await expect(dataExportPartLink(c, { id: TENANT, slug: "glow" }, ID, 2)).resolves.toBe(
      "https://storage.example/signed",
    );
    expect(rpc).toHaveBeenCalledWith("data_export_download", {
      p_tenant_id: TENANT,
      p_id: ID,
      p_part: 2,
    });
    expect(createSignedDownloadUrl).toHaveBeenCalledWith(
      "data-exports",
      `${TENANT}/${ID}/part-2.zip`,
      { downloadName: "makerzone-glow-2027-01-17-part-2-of-2.zip" },
    );
  });

  it("maps the database's refusals", () => {
    const owners = exportError({
      code: "42501",
      message: "Only the business's owners can do this.",
    });
    expect(owners.code).toBe("FORBIDDEN");
    expect(owners.message).toBe("Only the business's owners can export its data.");
    const busy = exportError({ code: "MZ035", message: "An export is already being prepared." });
    expect(busy.code).toBe("CONFLICT");
    expect(busy.message).toBe("An export is already being prepared.");
    expect(exportError({ code: "MZ036", message: "You can ask for 3 exports a day" }).code).toBe(
      "RATE_LIMITED",
    );
    expect(
      exportError({ code: "MZ037", message: "This export can no longer be downloaded" }).code,
    ).toBe("NOT_FOUND");
    expect(exportError({ code: "MZ030", message: "Enter the code" }).code).toBe("MFA_REQUIRED");
    expect(exportError({ code: "P0002", message: "This export was not found." }).code).toBe(
      "NOT_FOUND",
    );
  });

  it("throws the mapped error from the services", async () => {
    const { client: c } = client({ error: { code: "MZ036", message: "3 a day" } });
    const error = await requestDataExport(c, TENANT).catch((e: unknown) => e);
    expect(isAppError(error) && error.code).toBe("RATE_LIMITED");
  });
});
