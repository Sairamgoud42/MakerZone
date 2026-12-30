/**
 * Contact / communication history (FR-CRM-06, Task 11.6): what the business
 * sent a customer (email, SMS, WhatsApp) and the calls and other contacts
 * the team logged, latest first. Client-safe. The database checks every rule
 * again, and never gives a message's text (a sign-in code stays secret).
 */
import { z } from "zod";

export const CONTACT_NOTE_MAX_LENGTH = 1000;
export const COMMUNICATIONS_PAGE_SIZE = 20;

export const CONTACT_CHANNELS = ["call", "sms", "whatsapp", "email", "in_person", "other"] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

export const CONTACT_DIRECTIONS = ["outbound", "inbound"] as const;
export type ContactDirection = (typeof CONTACT_DIRECTIONS)[number];

export const CALL_OUTCOMES = [
  "reached",
  "no_answer",
  "busy",
  "left_message",
  "wrong_number",
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

/** How a message went, as the queue has it. Cancelled ones are not shown. */
export const MESSAGE_STATUSES = [
  "queued",
  "sending",
  "sent",
  "delivered",
  "bounced",
  "dead",
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export type MessageChannel = "email" | "sms" | "whatsapp";

export const CONTACT_CHANNEL_LABEL: Record<ContactChannel, string> = {
  call: "Call",
  sms: "SMS",
  whatsapp: "WhatsApp",
  email: "Email",
  in_person: "In person",
  other: "Other",
};

export const CALL_OUTCOME_LABEL: Record<CallOutcome, string> = {
  reached: "Spoke to them",
  no_answer: "No answer",
  busy: "Busy",
  left_message: "Left a message",
  wrong_number: "Wrong number",
};

export const MESSAGE_STATUS_LABEL: Record<MessageStatus, string> = {
  queued: "Scheduled",
  sending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  bounced: "Not delivered",
  dead: "Couldn't be sent",
};

/**
 * The messages a business sends its customers. Keep in step with
 * app_private.customer_event() (appointment.*, booking.*, customer.*).
 */
const MESSAGE_LABEL: Readonly<Record<string, string>> = {
  "appointment.reminder": "Appointment reminder",
  "appointment.feedback_request": "Feedback request",
  "booking.received": "Online booking received",
  "booking.deposit_refund": "Deposit refunded",
  "booking.deposit_refunded": "Late payment refunded",
  "customer.anniversary": "Anniversary greeting",
  "customer.birthday": "Birthday greeting",
  "customer.login_code": "Sign-in code for My bookings",
  "customer.revisit": "Re-visit reminder",
};

/** "Appointment reminder"; one not named here reads from its key ("booking.moved" → "Booking moved"). */
export function messageLabel(eventKey: string): string {
  if (Object.hasOwn(MESSAGE_LABEL, eventKey)) return MESSAGE_LABEL[eventKey];
  const words = eventKey.replaceAll(/[._]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface CommunicationMessage {
  kind: "message";
  id: string;
  /** When it was sent, or is to be while queued. */
  at: string;
  channel: MessageChannel;
  eventKey: string;
  status: MessageStatus;
  /** The number or address it went to. */
  to: string | null;
}

export interface CommunicationContact {
  kind: "contact";
  id: string;
  /** When it happened. */
  at: string;
  channel: ContactChannel;
  direction: ContactDirection;
  outcome: CallOutcome | null;
  note: string | null;
  /** Who logged it, as named then. */
  by: string | null;
  /** Logged by the caller: they may remove it. */
  mine: boolean;
}

export type CommunicationItem = CommunicationMessage | CommunicationContact;

export interface CommunicationsCursor {
  before: string;
  beforeId: string;
}

export interface CustomerCommunications {
  data: CommunicationItem[];
  /** Pass back as before / beforeId for the page before; null at the start. */
  next: CommunicationsCursor | null;
}

/** GET /api/v1/customers/{id}/communications */
export const communicationsQuerySchema = z
  .object({
    before: z.iso
      .datetime({ offset: true, error: "Use a date and time with its offset." })
      .optional(),
    beforeId: z.uuid({ error: "Use the id the last page gave." }).optional(),
    limit: z.coerce
      .number({ error: "Use a number." })
      .int({ error: "Use a whole number." })
      .min(1, { error: "Ask for 1 to 50." })
      .max(50, { error: "Ask for 1 to 50." })
      .default(COMMUNICATIONS_PAGE_SIZE),
  })
  .refine((q) => (q.before === undefined) === (q.beforeId === undefined), {
    error: "Give both before and beforeId, as the last page gave them.",
    path: ["beforeId"],
  });
export type CommunicationsQuery = z.infer<typeof communicationsQuerySchema>;

/**
 * POST /api/v1/customers/{id}/communications: a call or other contact.
 * contactedAt: when it happened, within the last year; now when not given.
 */
export const logContactSchema = z
  .object({
    channel: z.enum(CONTACT_CHANNELS, { error: "Choose how you were in touch." }),
    direction: z.enum(CONTACT_DIRECTIONS, { error: "Choose made or received." }).optional(),
    outcome: z.enum(CALL_OUTCOMES, { error: "Choose how the call went." }).nullish(),
    note: z
      .string({ error: "Write the note as text." })
      .trim()
      .max(CONTACT_NOTE_MAX_LENGTH, { error: `Use up to ${CONTACT_NOTE_MAX_LENGTH} characters.` })
      .optional(),
    contactedAt: z.iso
      .datetime({ offset: true, error: "Choose a date and time." })
      .refine((at) => Date.parse(at) <= Date.now() + 5 * 60_000, {
        error: "It can't be in the future.",
      })
      .optional(),
  })
  .strict()
  .refine((c) => !c.outcome || c.channel === "call", {
    error: "Only a call has an outcome.",
    path: ["outcome"],
  });
export type LogContactInput = z.infer<typeof logContactSchema>;
