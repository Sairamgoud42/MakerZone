/** Notification API schemas. Client-safe. */
import { z } from "zod";

import {
  CUSTOMER_CHANNELS,
  NOTIFICATION_CHANNELS,
  USER_NOTIFICATION_EVENT_KEYS,
  USER_NOTIFICATION_EVENTS,
} from "./channels";

export const listInAppQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  unreadOnly: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

/** PATCH /api/v1/notifications: mark some ({ ids }) or all ({ all: true }) read. */
export const markReadSchema = z.union([
  z.object({ ids: z.array(z.uuid()).min(1).max(100) }),
  z.object({ all: z.literal(true) }),
]);
export type MarkReadInput = z.infer<typeof markReadSchema>;

/** PATCH /api/v1/notification-settings: a channel for messages to customers on or off. */
export const notificationChannelInputSchema = z.object({
  channel: z.enum(CUSTOMER_CHANNELS),
  enabled: z.boolean(),
});
export type NotificationChannelInput = z.infer<typeof notificationChannelInputSchema>;

/** PATCH /api/v1/me/notification-preferences: one event on one channel, for yourself. */
export const notificationPreferenceInputSchema = z
  .object({
    eventKey: z.enum(USER_NOTIFICATION_EVENT_KEYS),
    channel: z.enum(NOTIFICATION_CHANNELS),
    enabled: z.boolean(),
  })
  .refine(
    (input) =>
      USER_NOTIFICATION_EVENTS.some(
        (e) =>
          e.key === input.eventKey && (e.channels as readonly string[]).includes(input.channel),
      ),
    { path: ["channel"], error: "These messages aren't sent that way." },
  );
export type NotificationPreferenceInput = z.infer<typeof notificationPreferenceInputSchema>;

/** PATCH /api/v1/customers/{id}/notification-channels: what the customer accepts on a channel. */
export const customerChannelInputSchema = z.object({
  channel: z.enum(CUSTOMER_CHANNELS),
  accepted: z.boolean(),
});
export type CustomerChannelInput = z.infer<typeof customerChannelInputSchema>;

// ── Templates (Task 10.3) ──────────────────────────────────────────────────

/** A template's place: /api/v1/notification-templates/{eventKey}/{channel}. */
export const templateKeySchema = z.object({
  eventKey: z
    .string()
    .max(100)
    .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, { error: "Unknown message." }),
  channel: z.enum(NOTIFICATION_CHANNELS),
});

const locale = z
  .string()
  .regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, { error: "Use a language code such as en or hi-IN." })
  .default("en");

/** ?locale= on DELETE /api/v1/notification-templates/{eventKey}/{channel}. */
export const templateLocaleQuerySchema = z.object({ locale });

const subject = z
  .string({ error: "Write a subject." })
  .trim()
  .min(1, { error: "Write a subject." })
  .max(200, { error: "Keep the subject to 200 characters." })
  .refine((s) => !/[\r\n]/.test(s), { error: "Keep the subject on one line." });

const body = z
  .string({ error: "Write the message." })
  .trim()
  .min(1, { error: "Write the message." })
  .max(10_000, { error: "Keep the message to 10,000 characters." });

/** PUT /api/v1/notification-templates/{eventKey}/{channel}: the business's own text. */
export const notificationTemplateInputSchema = z.object({ locale, subject, body });
export type NotificationTemplateInput = z.infer<typeof notificationTemplateInputSchema>;

/** PATCH /api/v1/admin/notification-templates/{id}: a platform template (Super Admins). */
export const platformTemplateInputSchema = z.object({
  subject,
  body,
  /** MSG91's template id, or the WhatsApp template's name; null: not registered. */
  providerTemplateId: z
    .string()
    .trim()
    .max(512, { error: "At most 512 characters." })
    .regex(/^[A-Za-z0-9_.:-]*$/, { error: "Use letters, digits and _ . : - only." })
    .nullable()
    .transform((v) => v || null),
  isActive: z.boolean(),
  reason: z
    .string({ error: "Give a reason." })
    .trim()
    .min(3, { error: "Give a reason (at least 3 characters)." })
    .max(500),
});
export type PlatformTemplateInput = z.infer<typeof platformTemplateInputSchema>;
