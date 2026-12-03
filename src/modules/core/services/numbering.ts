/**
 * Document numbering (FR-CORE-06): each branch's series per document type,
 * through document_numbering() (business_admin.settings.view; creates the
 * default series on the way) and set_document_series() (settings.update, all
 * branches, audited).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { DocumentSeriesInput, DocumentType } from "../numbering";

type Client = SupabaseClient<Database>;

const issue = (path: string, message: string) => ({ path, message });

const ERRORS: DatabaseErrorOptions = {
  fields: {
    document_series_prefix_format: issue(
      "prefix",
      "Use letters, digits, / or -, ending in a letter, / or -.",
    ),
    document_series_length: issue("prefix", "GST allows 16 characters: shorten the prefix."),
    document_series_padding_range: issue("padding", "Use 1 to 10 digits."),
    document_series_prefix_key: issue("prefix", "Another branch already uses this prefix."),
  },
  codes: {
    "22023": (e) =>
      new AppError("VALIDATION_FAILED", {
        message: `${e.message.charAt(0).toUpperCase()}${e.message.slice(1)}.`,
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    MZ019: (e) => {
      const message = "Another branch has already numbered documents with this prefix this year.";
      return new AppError("CONFLICT", {
        message,
        details: { issues: [issue("prefix", message)] },
        cause: e,
      });
    },
  },
};

const numberingError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const rowSchema = z.object({
  branch_id: z.string(),
  branch_name: z.string(),
  is_default: z.boolean(),
  gstin: z.string().nullable(),
  prefix: z.string(),
  include_fy: z.boolean(),
  padding: z.number(),
  reset_yearly: z.boolean(),
  financial_year: z.string(),
  next_number: z.string(),
});

export interface BranchNumbering {
  branchId: string;
  branchName: string;
  isDefault: boolean;
  gstin: string | null;
  prefix: string;
  includeFy: boolean;
  padding: number;
  resetYearly: boolean;
  /** The current financial year, e.g. "2026-27". */
  financialYear: string;
  /** What the next document will be numbered (a preview: nothing is taken). */
  nextNumber: string;
}

/** One entry per active branch, default branch first. */
export async function listDocumentNumbering(
  client: Client,
  tenantId: string,
  docType: DocumentType,
): Promise<BranchNumbering[]> {
  const { data, error } = await client.rpc("document_numbering", {
    p_tenant_id: tenantId,
    p_doc_type: docType,
  });
  if (error) throw numberingError(error);
  const parsed = z.array(rowSchema).safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("document_numbering returned an unexpected shape"),
    });
  }
  return parsed.data.map((r) => ({
    branchId: r.branch_id,
    branchName: r.branch_name,
    isDefault: r.is_default,
    gstin: r.gstin,
    prefix: r.prefix,
    includeFy: r.include_fy,
    padding: r.padding,
    resetYearly: r.reset_yearly,
    financialYear: r.financial_year,
    nextNumber: r.next_number,
  }));
}

export async function setDocumentSeries(
  client: Client,
  tenantId: string,
  branchId: string,
  docType: DocumentType,
  input: DocumentSeriesInput,
): Promise<void> {
  const { error } = await client.rpc("set_document_series", {
    p_tenant_id: tenantId,
    p_branch_id: branchId,
    p_doc_type: docType,
    p_config: {
      prefix: input.prefix,
      include_fy: input.includeFy,
      padding: input.padding,
      reset_yearly: input.resetYearly,
    },
  });
  if (error) throw numberingError(error);
}
