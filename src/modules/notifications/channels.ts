/**
 * Channels and preferences (§8.F, Task 10.2). Pure and client-safe.
 *
 *   Customers: only on the channels the business uses (email on, SMS and
 *   WhatsApp off until turned on) and the customer accepts (email and SMS
 *   unless they said no; WhatsApp once they agreed).
 *   Team members: everything, except the events below, which each may turn
 *   off per channel. Account, billing and plan-limit messages always come.
 */

export const NOTIFICATION_CHANNELS = ["email", "in_app", "sms", "whatsapp"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/** The channels a business messages its customers on. */
export const CUSTOMER_CHANNELS = ["email", "sms", "whatsapp"] as const;
export type CustomerChannel = (typeof CUSTOMER_CHANNELS)[number];

export const CHANNEL_LABELS: Readonly<Record<NotificationChannel, string>> = {
  email: "Email",
  in_app: "In the app",
  sms: "SMS",
  whatsapp: "WhatsApp",
};

/** What a customer accepts when they haven't said: WhatsApp needs their agreement. */
export const CUSTOMER_CHANNEL_DEFAULTS: Readonly<Record<CustomerChannel, boolean>> = {
  email: true,
  sms: true,
  whatsapp: false,
};

/**
 * Events a team member may turn off, on the channels each is sent on. Keep in
 * step with app_private.optional_notification_events().
 */
export const USER_NOTIFICATION_EVENTS = [
  {
    key: "booking.online",
    label: "Online bookings",
    description: "A customer booked on the business's booking page.",
    channels: ["in_app"],
  },
  {
    key: "crm.follow_up_due",
    label: "Follow-ups due",
    description: "A follow-up assigned to you is due.",
    channels: ["in_app"],
  },
  {
    key: "invitation.accepted",
    label: "Invitations accepted",
    description: "Someone you invited joined the business.",
    channels: ["in_app"],
  },
  {
    key: "subscription.payment_received",
    label: "Plan payments",
    description: "A payment for the business's plan came in.",
    channels: ["in_app"],
  },
  {
    key: "support.ticket_replied",
    label: "Support replies",
    description: "MakerZone support replied to a ticket you opened. The email always comes.",
    channels: ["in_app"],
  },
  {
    key: "support.ticket_resolved",
    label: "Support tickets resolved",
    description: "MakerZone support resolved a ticket you opened. The email always comes.",
    channels: ["in_app"],
  },
  {
    key: "usage.warning",
    label: "Nearing a plan limit",
    description: "The business has used most of something its plan allows.",
    channels: ["email", "in_app"],
  },
] as const satisfies readonly {
  key: string;
  label: string;
  description: string;
  channels: readonly NotificationChannel[];
}[];

export type UserNotificationEventKey = (typeof USER_NOTIFICATION_EVENTS)[number]["key"];

export const USER_NOTIFICATION_EVENT_KEYS = USER_NOTIFICATION_EVENTS.map((e) => e.key) as [
  UserNotificationEventKey,
  ...UserNotificationEventKey[],
];
