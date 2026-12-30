/**
 * Template management (§8.F, Task 10.3). Pure and client-safe.
 *
 * The texts a business may change: emails to its customers. SMS and WhatsApp
 * texts must match templates registered on MakerZone's account (DLT, Meta),
 * so only Super Admins change those. Keep CUSTOMER_TEMPLATES in step with
 * app_private.editable_notification_templates().
 */
import type { NotificationChannel } from "./channels";

export const CUSTOMER_TEMPLATES = [
  {
    eventKey: "appointment.reminder",
    channel: "email",
    label: "Appointment reminder",
    description: "Sent before each appointment, as set in the booking rules.",
  },
  {
    eventKey: "booking.received",
    channel: "email",
    label: "Online booking received",
    description: "Sent when a customer books online, before the booking is confirmed.",
  },
  {
    eventKey: "customer.birthday",
    channel: "email",
    label: "Birthday greeting",
    description: "Sent on a customer's birthday, when birthday greetings are on.",
  },
  {
    eventKey: "customer.anniversary",
    channel: "email",
    label: "Anniversary greeting",
    description: "Sent on a customer's anniversary, when anniversary greetings are on.",
  },
  {
    eventKey: "customer.revisit",
    channel: "email",
    label: "Re-visit reminder",
    description: "Sent some time after a customer's last visit, when re-visit reminders are on.",
  },
] as const satisfies readonly {
  eventKey: string;
  channel: NotificationChannel;
  label: string;
  description: string;
}[];

/** What a preview fills each variable with. */
export const SAMPLE_VARIABLES: Readonly<Record<string, string>> = {
  amount: "₹999.00",
  app_url: "https://app.example.com",
  branch_name: "Main branch",
  branch_phone: "+91 98765 43210",
  business_name: "Your business",
  contact: "To change or cancel it, call us on +91 98765 43210.",
  customer_name: "Priya Sharma",
  cycle: "monthly",
  date: "Monday, 7 January 2030",
  email: "priya@example.com",
  ends_on: "31 January 2030",
  last_visit: "24 January 2030",
  limit: "500",
  paid_until: "31 January 2030",
  plan_name: "Growth",
  reason: "Payment overdue",
  reply: "We've fixed the GSTIN on your invoices. Can you check the next one?",
  services: "Haircut, Hair colour",
  site_url: "https://your-business.makerzone.in",
  starts_on: "1 February 2030",
  subject: "Invoice shows the wrong GSTIN",
  ticket_id: "6f1c2a9e-4b7d-4e0a-9c3f-2d8e5b1a7c40",
  ticket_number: "1042",
  time: "10:00 AM",
  token: "Xy7Qp2Lm9Rt4Vb6Nc8Kd1Hf3Gj5Sw0Za",
  until: "31 January 2030",
  used: "450",
};

/**
 * The values a preview uses: the samples, the business's name, and the
 * variable's own name in brackets for one without a sample.
 */
export function previewVariables(
  variables: readonly string[],
  businessName?: string,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const name of variables) {
    values[name] = Object.hasOwn(SAMPLE_VARIABLES, name) ? SAMPLE_VARIABLES[name] : `[${name}]`;
  }
  if (businessName) values.business_name = businessName;
  return values;
}

const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/**
 * The {{variables}} in a text that the event doesn't have, each once, in
 * order (the database refuses them too).
 */
export function unknownVariables(text: string, allowed: readonly string[]): string[] {
  const unknown: string[] = [];
  for (const [, name] of text.matchAll(PLACEHOLDER)) {
    if (!allowed.includes(name) && !unknown.includes(name)) unknown.push(name);
  }
  return unknown;
}
