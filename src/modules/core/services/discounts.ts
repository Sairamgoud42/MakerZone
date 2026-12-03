/**
 * Discount approval (FR-CORE-09): the business's threshold and one-time
 * approval codes. The discounts themselves are applied by the GST engine and
 * checked by create_invoice.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { DiscountSettingsInput, IssueApprovalInput } from "../discounts";

type Client = SupabaseClient<Database>;

const ERRORS: DatabaseErrorOptions = {
  fields: {
    tenant_settings_discount_approval_range: {
      path: "discountApprovalPercent",
      message: "Use 0 to 100%.",
    },
    discount_approval_codes_max_percent_range: { path: "maxPercent", message: "Use 1 to 100%." },
  },
  codes: {
    "22023": (e) =>
      new AppError("VALIDATION_FAILED", {
        message: `${e.message.charAt(0).toUpperCase()}${e.message.slice(1)}.`,
        cause: e,
      }),
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: /all branches/.test(e.message)
          ? "You can only approve discounts at your own branches."
          : undefined,
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};

const discountError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

export interface DiscountSettings {
  /** Bills discounted by more than this need approval; null: no limit. */
  discountApprovalPercent: number | null;
}

export async function getDiscountSettings(
  client: Client,
  tenantId: string,
): Promise<DiscountSettings> {
  const { data, error } = await client
    .from("tenant_settings")
    .select("discount_approval_percent")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw discountError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Business not found." });
  return {
    discountApprovalPercent:
      data.discount_approval_percent === null ? null : Number(data.discount_approval_percent),
  };
}

export async function updateDiscountSettings(
  client: Client,
  tenantId: string,
  input: DiscountSettingsInput,
): Promise<void> {
  const { error } = await client.rpc("update_discount_settings", {
    p_tenant_id: tenantId,
    p_changes: { discount_approval_percent: input.discountApprovalPercent },
  });
  if (error) throw discountError(error);
}

export interface DiscountApproval {
  /** Shown once: "ABCD-EFGH". */
  code: string;
  maxPercent: number;
  expiresAt: string;
}

const approvalSchema = z.object({
  code: z.string(),
  max_percent: z.union([z.number(), z.string()]).transform(Number),
  expires_at: z.string(),
});

/** A one-time code for a branch, valid 15 minutes, up to maxPercent (default 100). */
export async function issueDiscountApproval(
  client: Client,
  tenantId: string,
  input: IssueApprovalInput,
): Promise<DiscountApproval> {
  const { data, error } = await client.rpc("issue_discount_approval", {
    p_tenant_id: tenantId,
    p_branch_id: input.branchId,
    p_max_percent: input.maxPercent,
  });
  if (error) throw discountError(error);
  const parsed = approvalSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("issue_discount_approval returned an unexpected shape"),
    });
  }
  return {
    code: parsed.data.code,
    maxPercent: parsed.data.max_percent,
    expiresAt: parsed.data.expires_at,
  };
}
