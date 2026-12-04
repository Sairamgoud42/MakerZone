import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { checkImportFile } from "./imports";

const utf8 = (text: string) => new TextEncoder().encode(text);

/** A client whose RPCs answer from `answers`, and whose job read returns what was stored. */
function client(existing: Record<string, string[]> = {}) {
  let stored: Record<string, unknown> = {};
  const rpc = vi.fn(async (name: string, args: { p_data?: Record<string, unknown> }) => {
    if (name === "find_existing_keys") return { data: existing, error: null };
    if (name === "create_import_job") {
      stored = args.p_data ?? {};
      return { data: "job-1", error: null };
    }
    return { data: null, error: null };
  });
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(async () => ({
      data: {
        id: "job-1",
        entity: stored.entity,
        file_name: stored.file_name,
        status: "validated",
        rows_total: stored.rows_total,
        ready_count: (stored.rows as unknown[]).length,
        rows_succeeded: 0,
        rows_failed: 0,
        problem_count: (stored.errors as unknown[]).length,
        created_at: "2026-12-04T10:00:00Z",
        completed_at: null,
        rows: stored.rows,
        errors: stored.errors,
      },
      error: null,
    })),
  };
  return {
    rpc,
    stored: () => stored,
    client: { rpc, from: vi.fn(() => query) } as unknown as SupabaseClient<Database>,
  };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

const CSV = [
  "Name *,Phone,Email",
  "Asha Rao,98765 43210,asha@example.com",
  "Ravi,12345,",
  "Asha again,+91 98765 43210,",
  "Meena,98000 00001,MEENA@example.com",
  "Old friend,98000 00099,",
].join("\n");

describe("checkImportFile", () => {
  it("stores the ready rows and every problem, by row, without importing", async () => {
    const c = client({ phones: ["+919800000099"], emails: [], codes: [] });
    const job = await checkImportFile(c.client, "t-1", {
      entity: "customers",
      fileName: "clients.csv",
      bytes: utf8(CSV),
    });

    expect(c.rpc).toHaveBeenCalledWith("find_existing_keys", {
      p_tenant_id: "t-1",
      p_entity: "customers",
      p_values: {
        phones: ["+919876543210", "+919800000001", "+919800000099"],
        emails: ["asha@example.com", "meena@example.com"],
        codes: [],
      },
    });
    expect(c.stored()).toMatchObject({
      entity: "customers",
      file_name: "clients.csv",
      rows_total: 5,
      rows: [
        {
          line: 2,
          data: { full_name: "Asha Rao", phone_e164: "+919876543210", email: "asha@example.com" },
        },
        {
          line: 5,
          data: { full_name: "Meena", phone_e164: "+919800000001", email: "meena@example.com" },
        },
      ],
    });
    expect(job.problems).toEqual([
      { line: 3, column: "Phone", message: expect.stringMatching(/^Enter a valid phone number/) },
      { line: 4, column: "Phone", message: "The same phone is on row 2." },
      { line: 6, column: "Phone", message: "A customer with this phone already exists." },
    ]);
    expect(job).toMatchObject({ rowsTotal: 5, rowsReady: 2, problemCount: 3 });
    expect(job.preview).toEqual({
      columns: ["Row", "Name", "Phone", "Email"],
      rows: [
        ["2", "Asha Rao", "+91 98765 43210", "asha@example.com"],
        ["5", "Meena", "+91 98000 00001", "meena@example.com"],
      ],
    });
  });

  it("refuses a file without the required columns, and stores nothing", async () => {
    const c = client();
    await rejectsWith(
      checkImportFile(c.client, "t-1", {
        entity: "services",
        fileName: "s.csv",
        bytes: utf8("Name,Price\nCut,500"),
      }),
      (e) =>
        e.code === "VALIDATION_FAILED" &&
        e.message ===
          "The first row needs these columns: Duration (minutes). Start from the template.",
    );
    expect(c.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty file", "a.csv", new Uint8Array(), "This file is empty."],
    ["a PDF", "a.pdf", utf8("%PDF-1.4"), "Use an Excel (.xlsx) or CSV file."],
    ["a header only", "a.csv", utf8("Name,Phone\n"), "This file has a header but no rows."],
  ])("refuses %s", async (_, fileName, bytes, message) => {
    await rejectsWith(
      checkImportFile(client().client, "t-1", { entity: "customers", fileName, bytes }),
      (e) => e.code === "VALIDATION_FAILED" && e.message === message,
    );
  });
});
