/**
 * Customers' consent (Task 12.8): the consent record a business keeps, and
 * the choices a customer makes from the link in its marketing messages.
 * Client-safe.
 */
import { z } from "zod";

export const CONSENT_PURPOSES = ["marketing", "email", "sms", "whatsapp"] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export const CONSENT_PURPOSE_LABEL: Record<ConsentPurpose, string> = {
  marketing: "Offers and greetings",
  email: "Email",
  sms: "SMS",
  whatsapp: "WhatsApp",
};

export const CONSENT_SOURCES = ["staff", "import", "booking", "portal", "link", "reply"] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

export const CONSENT_SOURCE_LABEL: Record<ConsentSource, string> = {
  staff: "Recorded by the team",
  import: "Imported",
  booking: "When booking online",
  portal: "In the customer portal",
  link: "From a message's link",
  reply: "Replied STOP",
};

export const MESSAGE_CHANNELS = ["email", "sms", "whatsapp"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

/** The token in an unsubscribe link: 32 base64url characters. */
export const consentTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32}$/);

/** What a customer receives, as their link's page shows it. */
export interface ConsentPreferences {
  businessName: string;
  /** First name only. */
  customerName: string;
  marketing: boolean;
  /** The channels the business uses and can reach them on. */
  channels: { channel: MessageChannel; accepted: boolean }[];
}

/** PUT /api/public/consent/{token}: what changes (at least one). */
export const consentChoicesSchema = z
  .object({
    marketing: z.boolean().optional(),
    email: z.boolean().optional(),
    sms: z.boolean().optional(),
    whatsapp: z.boolean().optional(),
  })
  .strict()
  .refine((c) => Object.values(c).some((v) => v !== undefined), {
    error: "Choose what to change.",
  });
export type ConsentChoices = z.infer<typeof consentChoicesSchema>;

export interface ConsentEvent {
  purpose: ConsentPurpose;
  granted: boolean;
  source: ConsentSource;
  recordedBy: string | null;
  recordedAt: string;
}

/** The customer page's consent record. */
export interface CustomerConsentHistory {
  marketing: { granted: boolean; source: ConsentSource | null; since: string | null };
  events: ConsentEvent[];
}

/** A business's privacy notice on its own site. */
export interface SitePrivacyNotice {
  legalName: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  sendsOffers: boolean;
  asksFeedback: boolean;
}
