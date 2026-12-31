/**
 * Customers' consent (Task 12.8): the choices behind an unsubscribe link (on
 * the business's site, for a customer without an account: service role,
 * rate-limited per address), the consent record the team sees, marketing
 * consent from an online booking, and a business's privacy notice.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase, type DatabaseError } from "@/lib/supabase/errors";
import { addressLines } from "@/modules/core";
import { takeRateLimits, type RateLimit } from "@/services/rate-limit";
import type { Database } from "@/types/database";

import {
  CONSENT_PURPOSES,
  CONSENT_SOURCES,
  MESSAGE_CHANNELS,
  type ConsentChoices,
  type ConsentPreferences,
  type CustomerConsentHistory,
  type SitePrivacyNotice,
} from "../consent";

type Client = SupabaseClient<Database>;

const LINK_NOT_FOUND = "This link isn't right, or it has expired.";

export function consentError(error: DatabaseError): AppError {
  return toAppErrorFromDatabase(error, {
    codes: {
      P0002: (e) => new AppError("NOT_FOUND", { message: LINK_NOT_FOUND, cause: e }),
      "22023": (e) =>
        new AppError("VALIDATION_FAILED", {
          message: "That choice isn't available.",
          cause: e,
        }),
    },
  });
}

function unexpected(fn: string, cause: unknown): AppError {
  return new AppError("INTERNAL", { message: `${fn} returned an unexpected shape`, cause });
}

export interface ConsentCaller {
  ip?: string;
}

const ipLimit = (
  bucket: string,
  tenantId: string,
  caller: ConsentCaller,
  max: number,
): RateLimit[] =>
  caller.ip ? [{ bucket, key: `${tenantId}:${caller.ip}`, windowSeconds: 600, max }] : [];

const preferencesSchema = z
  .object({
    business_name: z.string(),
    customer_name: z.string(),
    marketing: z.boolean(),
    channels: z.array(z.object({ channel: z.enum(MESSAGE_CHANNELS), accepted: z.boolean() })),
  })
  .transform((p): ConsentPreferences => ({
    businessName: p.business_name,
    customerName: p.customer_name,
    marketing: p.marketing,
    channels: p.channels,
  }));

/** What the customer of this business's link receives; NOT_FOUND for any other. */
export async function getConsentPreferences(
  tenantId: string,
  token: string,
  caller: ConsentCaller = {},
): Promise<ConsentPreferences> {
  await takeRateLimits(ipLimit("consent.open.ip", tenantId, caller, 120));
  const { data, error } = await getSupabaseAdminClient().rpc("consent_preferences", {
    p_tenant_id: tenantId,
    p_token: token,
  });
  if (error) throw consentError(error);
  const parsed = preferencesSchema.safeParse(data);
  if (!parsed.success) throw unexpected("consent_preferences", parsed.error);
  return parsed.data;
}

/** Changes the customer's choices (recorded as from the link). */
export async function setConsentPreferences(
  tenantId: string,
  token: string,
  choices: ConsentChoices,
  caller: ConsentCaller = {},
): Promise<ConsentPreferences> {
  await takeRateLimits(ipLimit("consent.change.ip", tenantId, caller, 30));
  const { data, error } = await getSupabaseAdminClient().rpc("set_consent_preferences", {
    p_tenant_id: tenantId,
    p_token: token,
    p_choices: choices,
  });
  if (error) throw consentError(error);
  const parsed = preferencesSchema.safeParse(data);
  if (!parsed.success) throw unexpected("set_consent_preferences", parsed.error);
  return parsed.data;
}

const historySchema = z
  .object({
    marketing: z.object({
      granted: z.boolean(),
      source: z.enum(CONSENT_SOURCES).nullable(),
      since: z.string().nullable(),
    }),
    events: z.array(
      z.object({
        purpose: z.enum(CONSENT_PURPOSES),
        granted: z.boolean(),
        source: z.enum(CONSENT_SOURCES),
        recorded_by: z.string().nullable(),
        recorded_at: z.string(),
      }),
    ),
  })
  .transform((h): CustomerConsentHistory => ({
    marketing: h.marketing,
    events: h.events.map((e) => ({
      purpose: e.purpose,
      granted: e.granted,
      source: e.source,
      recordedBy: e.recorded_by,
      recordedAt: e.recorded_at,
    })),
  }));

/** The customer's consent record (core.customer.view), latest first. */
export async function getCustomerConsentHistory(
  client: Client,
  tenantId: string,
  customerId: string,
): Promise<CustomerConsentHistory> {
  const { data, error } = await client.rpc("customer_consent_history", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
  });
  if (error) {
    throw toAppErrorFromDatabase(error, {
      codes: {
        P0002: (e) => new AppError("NOT_FOUND", { message: "Customer not found.", cause: e }),
      },
    });
  }
  const parsed = historySchema.safeParse(data);
  if (!parsed.success) throw unexpected("customer_consent_history", parsed.error);
  return parsed.data;
}

/** The customer of a fresh online booking agreed to offers. Whether it changed. */
export async function recordBookingMarketingConsent(
  tenantId: string,
  appointmentId: string,
): Promise<boolean> {
  const { data, error } = await getSupabaseAdminClient().rpc("record_booking_marketing_consent", {
    p_tenant_id: tenantId,
    p_appointment_id: appointmentId,
  });
  if (error) throw consentError(error);
  return data === true;
}

const noticeSchema = z.object({
  legal_name: z.string(),
  display_name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.record(z.string(), z.unknown()).nullable().catch(null),
  sends_offers: z.boolean(),
  asks_feedback: z.boolean(),
});

/** What a business's privacy notice says about it; null for an inactive one. */
export async function getSitePrivacyNotice(tenantId: string): Promise<SitePrivacyNotice | null> {
  const { data, error } = await getSupabaseAdminClient().rpc("site_privacy_notice", {
    p_tenant_id: tenantId,
  });
  if (error) throw consentError(error);
  if (data === null) return null;
  const parsed = noticeSchema.safeParse(data);
  if (!parsed.success) throw unexpected("site_privacy_notice", parsed.error);
  const n = parsed.data;
  const lines = addressLines(
    n.address
      ? Object.fromEntries(
          Object.entries(n.address).filter((e): e is [string, string] => typeof e[1] === "string"),
        )
      : null,
  );
  return {
    legalName: n.legal_name,
    displayName: n.display_name,
    email: n.email,
    phone: n.phone,
    address: lines.length > 0 ? lines.join(", ") : null,
    sendsOffers: n.sends_offers,
    asksFeedback: n.asks_feedback,
  };
}
