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
