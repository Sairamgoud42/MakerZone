/**
 * The subscription history (Task 9.8, §8.B): every status and plan change,
 * MakerZone's changes, payments, refunds and scheduled plan changes, newest
 * first, grouped by moment, from subscription_history() with the caller's
 * client (business_admin.subscription.view).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import { BILLING_CYCLES } from "@/modules/saas";
import type { Database } from "@/types/database";

import type { HistoryActor, SubscriptionHistory } from "../validations";

type Client = SupabaseClient<Database>;

/** numeric arrives as a number or a string depending on the driver. */
const amount = z.union([z.number(), z.string()]).transform(Number);
const document = z.object({ id: z.string(), number: z.string() });

const actorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("member"), name: z.string().nullable(), is_you: z.boolean() }),
  z.object({ kind: z.literal("makerzone") }),
  z.object({ kind: z.literal("automatic") }),
]);

const entrySchema = z.object({
  type: z.string(),
  from_status: z.string().nullable(),
  to_status: z.string().nullable(),
  plan: z.string().nullable(),
  previous_plan: z.string().nullable(),
  // Anything else (an old event) is left out rather than failing the page.
  billing_cycle: z.string().nullable(),
  amount: amount.nullable(),
  currency: z.string().nullable(),
  method: z.string().nullable(),
  renewal: z.boolean().nullable(),
  until: z.string().nullable(),
  module: z.string().nullable(),
  status: z.string().nullable(),
  document: document.nullable(),
});

const historySchema = z.object({
  timezone: z.string(),
  next_before: z.string().nullable(),
  moments: z.array(z.object({ at: z.string(), actor: actorSchema, entries: z.array(entrySchema) })),
});

const isCycle = (value: string | null): value is (typeof BILLING_CYCLES)[number] =>
  (BILLING_CYCLES as readonly (string | null)[]).includes(value);

export interface HistoryQuery {
  /** next_before of the previous page; omitted for the newest. */
  before?: string;
  /** Moments per page, 1–100 (30). */
  limit?: number;
}

export async function getSubscriptionHistory(
  client: Client,
  tenantId: string,
  query: HistoryQuery = {},
): Promise<SubscriptionHistory> {
  const { data, error } = await client.rpc("subscription_history", {
    p_tenant_id: tenantId,
    ...(query.before ? { p_before: query.before } : {}),
    ...(query.limit ? { p_limit: query.limit } : {}),
  });
  if (error) throw toAppErrorFromDatabase(error);
  const parsed = historySchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("subscription_history returned an unexpected shape"),
    });
  }
  return {
    timezone: parsed.data.timezone,
    nextBefore: parsed.data.next_before,
    moments: parsed.data.moments.map((moment) => ({
      at: moment.at,
      actor: (moment.actor.kind === "member"
        ? { kind: "member", name: moment.actor.name, isYou: moment.actor.is_you }
        : { kind: moment.actor.kind }) satisfies HistoryActor,
      entries: moment.entries.map((entry) => ({
        type: entry.type,
        fromStatus: entry.from_status,
        toStatus: entry.to_status,
        plan: entry.plan,
        previousPlan: entry.previous_plan,
        billingCycle: isCycle(entry.billing_cycle) ? entry.billing_cycle : null,
        amount: entry.amount,
        currency: entry.currency,
        method: entry.method,
        renewal: entry.renewal ?? false,
        until: entry.until,
        module: entry.module,
        status: entry.status,
        document: entry.document,
      })),
    })),
  };
}
