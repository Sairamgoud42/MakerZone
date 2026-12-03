import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError, type AppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import { listDocumentNumbering, setDocumentSeries } from "./numbering";

function client(rpc: { data: unknown; error: unknown }) {
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return { rpc: rpcFn, client: { rpc: rpcFn } as unknown as SupabaseClient<Database> };
}

const rejectsWith = async (promise: Promise<unknown>, check: (e: AppError) => boolean) =>
  expect(promise).rejects.toSatisfy((e: unknown) => isAppError(e) && check(e));

const input = { prefix: "GLW/", includeFy: true, padding: 4, resetYearly: true };

describe("listDocumentNumbering", () => {
  it("maps each branch's series", async () => {
    const c = client({
      data: [
        {
          branch_id: "b-1",
          branch_name: "Main",
          is_default: true,
          gstin: null,
          prefix: "INV/",
          include_fy: true,
          padding: 4,
          reset_yearly: true,
          financial_year: "2026-27",
          next_number: "INV/26-27/0001",
        },
      ],
      error: null,
    });
    expect(await listDocumentNumbering(c.client, "t-1", "invoice")).toEqual([
      {
        branchId: "b-1",
        branchName: "Main",
        isDefault: true,
        gstin: null,
        prefix: "INV/",
        includeFy: true,
        padding: 4,
        resetYearly: true,
        financialYear: "2026-27",
        nextNumber: "INV/26-27/0001",
      },
    ]);
    expect(c.rpc).toHaveBeenCalledWith("document_numbering", {
      p_tenant_id: "t-1",
      p_doc_type: "invoice",
    });
  });
});

describe("setDocumentSeries", () => {
  it("sends snake_case settings", async () => {
    const c = client({ data: null, error: null });
    await setDocumentSeries(c.client, "t-1", "b-1", "invoice", input);
    expect(c.rpc).toHaveBeenCalledWith("set_document_series", {
      p_tenant_id: "t-1",
      p_branch_id: "b-1",
      p_doc_type: "invoice",
      p_config: { prefix: "GLW/", include_fy: true, padding: 4, reset_yearly: true },
    });
  });

  it("puts a prefix another branch used this year on the prefix field", async () => {
    const c = client({ data: null, error: { code: "MZ019", message: "used" } });
    await rejectsWith(
      setDocumentSeries(c.client, "t-1", "b-1", "invoice", input),
      (e) =>
        e.code === "CONFLICT" &&
        JSON.stringify(e.details) ===
          JSON.stringify({
            issues: [
              {
                path: "prefix",
                message:
                  "Another branch has already numbered documents with this prefix this year.",
              },
            ],
          }),
    );
  });

  it("explains a prefix another branch has", async () => {
    const c = client({
      data: null,
      error: {
        code: "23505",
        message: 'duplicate key value violates unique constraint "document_series_prefix_key"',
      },
    });
    await rejectsWith(
      setDocumentSeries(c.client, "t-1", "b-1", "invoice", input),
      (e) => e.code === "CONFLICT" && e.message === "Another branch already uses this prefix.",
    );
  });
});
