/**
 * A business's SMS and WhatsApp credits (Task 10.5): what it has, what it used
 * this month, the latest grants, and adding or taking away credits. Through
 * admin_* functions: platform admins see them; Super Admins change them, with
 * a reason, audited.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { MessagingCreditsGrantInput } from "../validations";

type Client = SupabaseClient<Database>;

/** "amount: add or take away …" → "Add or take away ….": the database's message, as a sentence. */
function sentence(text: string): string {
  const message = text.replace(/^[a-z_]+: /, "");
  return `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;
}
const ERRORS: DatabaseErrorOptions = {
  codes: {
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message) }),
    // Below 0, or no reason (require_reason).
    MZ011: (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message) }),
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message) }),
  },
};

const channel = z.enum(["sms", "whatsapp"]);
const creditsSchema = z.object({
  balances: z.array(
    z.object({
      channel,
      balance: z.number(),
      used_this_month: z.number(),
      updated_at: z.string().nullable(),
    }),
  ),
  grants: z.array(
    z.object({
      id: z.string(),
      channel,
      amount: z.number(),
      balance_after: z.number(),
      reason: z.string().nullable(),
      by: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
});

export interface AdminMessagingCredits {
  balances: {
    channel: "sms" | "whatsapp";
    balance: number;
    /** Messages paid with credits in the business's month. */
    usedThisMonth: number;
    updatedAt: string | null;
  }[];
  /** The latest 20 grants (top-ups and corrections), newest first. */
  grants: {
    id: string;
    channel: "sms" | "whatsapp";
    /** Added (+) or taken away (−). */
    amount: number;
    balanceAfter: number;
    reason: string | null;
    /** The Super Admin's email. */
    by: string | null;
    createdAt: string;
  }[];
}

export async function getMessagingCredits(
  client: Client,
  tenantId: string,
): Promise<AdminMessagingCredits> {
  const { data, error } = await client.rpc("admin_messaging_credits", { p_tenant_id: tenantId });
  if (error) throw toAppErrorFromDatabase(error, ERRORS);
  const parsed = creditsSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("admin_messaging_credits returned an unexpected shape"),
    });
  }
  return {
    balances: parsed.data.balances.map((b) => ({
      channel: b.channel,
      balance: b.balance,
      usedThisMonth: b.used_this_month,
      updatedAt: b.updated_at,
    })),
    grants: parsed.data.grants.map((e) => ({
      id: e.id,
      channel: e.channel,
      amount: e.amount,
      balanceAfter: e.balance_after,
      reason: e.reason,
      by: e.by,
      createdAt: e.created_at,
    })),
  };
}

/** Adds credits (a top-up) or takes them away (never below 0). Returns the new balance. */
export async function grantMessagingCredits(
  client: Client,
  tenantId: string,
  input: MessagingCreditsGrantInput,
): Promise<number> {
  const { data, error } = await client.rpc("admin_grant_messaging_credits", {
    p_tenant_id: tenantId,
    p_channel: input.channel,
    p_amount: input.amount,
    p_reason: input.reason,
  });
  if (error) throw toAppErrorFromDatabase(error, ERRORS);
  return data;
}
