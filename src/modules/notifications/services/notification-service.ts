/**
 * NotificationService (§8.F): queue a notification from server code.
 *
 * Database functions queue their own notifications in the same transaction
 * (app_private.enqueue_notification). Server code that is not inside such a
 * transaction uses this, then the dispatcher sends it.
 */
import "server-only";

import { after } from "next/server";

import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/types/database";

import { dispatchNotifications } from "./dispatcher";

export interface EnqueueInput {
  tenantId: string;
  /** `entity.verb`, e.g. "invoice.issued". A template must exist for it. */
  eventKey: string;
  channel: "email" | "in_app" | "sms" | "whatsapp";
  /** A user (their email is looked up when sending)… */
  userId?: string;
  /** …or a plain email address (email channel only). */
  email?: string;
  /** sms, whatsapp: the number to send to (E.164, e.g. +919876543210). */
  phone?: string;
  payload?: Record<string, unknown>;
  sendAt?: Date;
  /** Queue at most once per key. */
  dedupeKey?: string;
  locale?: string;
}

export const notificationService = {
  /**
   * The notification's id, or null when it was not queued: the recipient
   * turned this event off, or (customers) the business doesn't use the channel.
   */
  async enqueue(input: EnqueueInput): Promise<string | null> {
    const { data, error } = await getSupabaseAdminClient().rpc("enqueue_notification", {
      p_tenant_id: input.tenantId,
      p_event_key: input.eventKey,
      p_channel: input.channel,
      p_recipient_user_id: input.userId as string,
      p_recipient_email: input.email,
      p_recipient_phone: input.phone,
      p_payload: (input.payload ?? {}) as Json,
      p_send_at: input.sendAt?.toISOString(),
      p_dedupe_key: input.dedupeKey,
      p_locale: input.locale,
    });
    if (error) throw new Error(`enqueue_notification: ${error.message}`);
    return data;
  },
};

/**
 * Sends due notifications after the response has gone out, so a request that
 * queued something (sign-up, accepting an invitation) is delivered without
 * waiting for the next cron run. Errors are logged, never thrown.
 */
export function dispatchSoon(): void {
  after(async () => {
    try {
      await dispatchNotifications();
    } catch (err) {
      logger.error("notification dispatch failed", { err });
    }
  });
}
