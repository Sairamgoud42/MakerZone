/**
 * The business's channels, team members' own preferences and customers'
 * consent (§8.F, Task 10.2). Writes go through database functions, which
 * check permissions, record who and when, and move upcoming reminders.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseError } from "@/lib/supabase/errors";
import { messagingAvailable } from "@/services/messaging";
import type { Database } from "@/types/database";

import {
  CHANNEL_LABELS,
  CUSTOMER_CHANNEL_DEFAULTS,
  CUSTOMER_CHANNELS,
  USER_NOTIFICATION_EVENTS,
  type CustomerChannel,
  type NotificationChannel,
  type UserNotificationEventKey,
} from "../channels";
import type {
  CustomerChannelInput,
  NotificationChannelInput,
  NotificationPreferenceInput,
} from "../validations";

type Client = SupabaseClient<Database>;

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

function preferencesError(error: DatabaseError): AppError {
  return toAppErrorFromDatabase(error, {
    codes: {
      "22023": (e) =>
        new AppError("VALIDATION_FAILED", {
          message: sentence(e.message.replace(/^[a-z_]+: /, "")),
          cause: e,
        }),
      P0002: (e) => new AppError("NOT_FOUND", { message: "Customer not found.", cause: e }),
      MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    },
  });
}

// ── The business's channels ────────────────────────────────────────────────

export interface ChannelSetting {
  channel: CustomerChannel;
  enabled: boolean;
  /** Appointment reminders can go on it (SMS, WhatsApp: the template is registered). */
  remindersReady: boolean;
  /** The platform can send on it (SMS, WhatsApp: the provider is set up). */
  available: boolean;
  updatedAt: string | null;
  /**
   * SMS, WhatsApp (Task 10.5): messages sent this month, the month's allowance
   * (null: no limit) and the credits used after it. Email: null (not metered).
   */
  usage: { used: number; allowance: number | null; credits: number } | null;
}

const settingsSchema = z.array(
  z.object({
    channel: z.enum(CUSTOMER_CHANNELS),
    enabled: z.boolean(),
    reminders_ready: z.boolean(),
    updated_at: z.string().nullable(),
    used: z.number().nullable().default(null),
    allowance: z.number().nullable().default(null),
    credits: z.number().nullable().default(null),
  }),
);

const available = (channel: CustomerChannel) =>
  channel === "email" ? true : messagingAvailable(channel);

export async function getNotificationSettings(
  client: Client,
  tenantId: string,
): Promise<ChannelSetting[]> {
  const { data, error } = await client.rpc("notification_settings", { p_tenant_id: tenantId });
  if (error) throw preferencesError(error);
  return settingsSchema.parse(data).map((row) => ({
    channel: row.channel,
    enabled: row.enabled,
    remindersReady: row.reminders_ready,
    available: available(row.channel),
    updatedAt: row.updated_at,
    usage:
      row.channel === "email"
        ? null
        : { used: row.used ?? 0, allowance: row.allowance, credits: row.credits ?? 0 },
  }));
}

/** Turns a channel on or off for messages to customers; upcoming reminders follow. */
export async function setNotificationChannel(
  client: Client,
  tenantId: string,
  input: NotificationChannelInput,
): Promise<ChannelSetting[]> {
  if (input.enabled && !available(input.channel)) {
    throw new AppError("CONFLICT", {
      message: `${CHANNEL_LABELS[input.channel]} isn't set up on MakerZone yet, so it can't be turned on.`,
    });
  }
  const { error } = await client.rpc("set_notification_channel", {
    p_tenant_id: tenantId,
    p_channel: input.channel,
    p_enabled: input.enabled,
  });
  if (error) throw preferencesError(error);
  return getNotificationSettings(client, tenantId);
}

// ── A team member's own preferences ────────────────────────────────────────

export interface UserPreference {
  eventKey: UserNotificationEventKey;
  label: string;
  description: string;
  channels: { channel: NotificationChannel; enabled: boolean }[];
}

/** The events you may turn off, and on which channels you get them. */
export async function listMyNotificationPreferences(
  client: Client,
  tenantId: string,
  userId: string,
): Promise<UserPreference[]> {
  const { data, error } = await client
    .from("notification_preferences")
    .select("event_key, channel, enabled")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId);
  if (error) throw preferencesError(error);
  const off = new Set(
    data.filter((row) => !row.enabled).map((row) => `${row.event_key}|${row.channel}`),
  );
  return USER_NOTIFICATION_EVENTS.map((event) => ({
    eventKey: event.key,
    label: event.label,
    description: event.description,
    channels: event.channels.map((channel) => ({
      channel,
      enabled: !off.has(`${event.key}|${channel}`),
    })),
  }));
}

export async function setMyNotificationPreference(
  client: Client,
  tenantId: string,
  userId: string,
  input: NotificationPreferenceInput,
): Promise<UserPreference[]> {
  const { error } = await client.rpc("set_my_notification_preference", {
    p_tenant_id: tenantId,
    p_event_key: input.eventKey,
    p_channel: input.channel,
    p_enabled: input.enabled,
  });
  if (error) throw preferencesError(error);
  return listMyNotificationPreferences(client, tenantId, userId);
}

// ── A customer's consent ───────────────────────────────────────────────────

export interface CustomerChannelChoice {
  channel: CustomerChannel;
  accepted: boolean;
  /** When it was recorded (null: never asked, the default applies). */
  recordedAt: string | null;
  /** staff · booking · customer · reply */
  source: string | null;
}

export async function getCustomerChannels(
  client: Client,
  tenantId: string,
  customerId: string,
): Promise<CustomerChannelChoice[]> {
  const { data, error } = await client
    .from("notification_preferences")
    .select("channel, enabled, source, updated_at")
    .eq("tenant_id", tenantId)
    .eq("customer_id", customerId)
    .is("event_key", null);
  if (error) throw preferencesError(error);
  return CUSTOMER_CHANNELS.map((channel) => {
    const row = data.find((r) => r.channel === channel);
    return {
      channel,
      accepted: row ? row.enabled : CUSTOMER_CHANNEL_DEFAULTS[channel],
      recordedAt: row?.updated_at ?? null,
      source: row?.source ?? null,
    };
  });
}

/** Records what the customer accepts on a channel; their upcoming reminders follow. */
export async function setCustomerChannel(
  client: Client,
  tenantId: string,
  customerId: string,
  input: CustomerChannelInput,
): Promise<CustomerChannelChoice[]> {
  const { error } = await client.rpc("set_customer_notification_channel", {
    p_tenant_id: tenantId,
    p_customer_id: customerId,
    p_channel: input.channel,
    p_enabled: input.accepted,
  });
  if (error) throw preferencesError(error);
  return getCustomerChannels(client, tenantId, customerId);
}
