/**
 * public.webhook_events (§16.3): every incoming webhook event, stored once per
 * provider and event id after its signature was checked, and marked with how
 * its handling went. Shared by the payment and delivery webhooks.
 */
import "server-only";

import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import type { Json } from "@/types/database";

/** webhook_events.provider */
export type WebhookProvider = "razorpay" | "resend" | "sms" | "whatsapp";

export interface StoredWebhookEvent {
  id: string;
  /** received (new, or failed before) · processed · ignored · failed */
  status: string;
  attempts: number;
}

const MAX_ERROR_LENGTH = 1000;

/** Stores the event if it is new; either way, its row. */
export async function storeWebhookEvent(
  provider: WebhookProvider,
  event: { id: string; type: string; payload: Record<string, unknown> },
): Promise<StoredWebhookEvent> {
  const admin = getSupabaseAdminClient();
  const inserted = await admin
    .from("webhook_events")
    .upsert(
      {
        provider,
        event_id: event.id,
        event_type: event.type,
        payload: event.payload as NonNullable<Json>,
      },
      { onConflict: "provider,event_id", ignoreDuplicates: true },
    )
    .select("id, status, attempts");
  if (inserted.error) throw toAppErrorFromDatabase(inserted.error);
  if (inserted.data[0]) return inserted.data[0];

  const existing = await admin
    .from("webhook_events")
    .select("id, status, attempts")
    .eq("provider", provider)
    .eq("event_id", event.id)
    .single();
  if (existing.error) throw toAppErrorFromDatabase(existing.error);
  return existing.data;
}

/** Whether the event was handled before: nothing more to do. */
export function alreadyHandled(stored: StoredWebhookEvent): boolean {
  return stored.status === "processed" || stored.status === "ignored";
}

/** Records how handling the event went (failed: the provider sends it again). */
export async function finishWebhookEvent(
  stored: StoredWebhookEvent,
  status: "processed" | "ignored" | "failed",
  error?: string,
): Promise<void> {
  const { error: dbError } = await getSupabaseAdminClient()
    .from("webhook_events")
    .update({
      status,
      attempts: stored.attempts + 1,
      last_error: error ? error.slice(0, MAX_ERROR_LENGTH) : null,
      processed_at: status === "failed" ? null : new Date().toISOString(),
    })
    .eq("id", stored.id);
  if (dbError) throw toAppErrorFromDatabase(dbError);
}
