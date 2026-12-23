/**
 * Template management (§8.F, Task 10.3): a business's own texts for the
 * emails its customers get, and the platform's templates (Super Admins).
 * Written through database functions, which check permissions and the
 * variables a text may use, and audit every change.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseError } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import { CUSTOMER_TEMPLATES } from "../catalogue";
import { NOTIFICATION_CHANNELS, type NotificationChannel } from "../channels";
import type { NotificationTemplateInput, PlatformTemplateInput } from "../validations";

type Client = SupabaseClient<Database>;

const FIELDS: Record<string, string> = {
  event_key: "eventKey",
  provider_template_id: "providerTemplateId",
  is_active: "isActive",
};

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

/** "body: {{x}} isn't available…" → VALIDATION_FAILED on that field. */
function templateError(error: DatabaseError): AppError {
  return toAppErrorFromDatabase(error, {
    codes: {
      "22023": (e) => {
        const match = /^([a-z_]+): ([\s\S]*)$/.exec(e.message);
        const message = sentence(match ? match[2] : e.message);
        const path = match ? (FIELDS[match[1]] ?? match[1]) : "";
        return new AppError("VALIDATION_FAILED", {
          message,
          details: { issues: [{ path, message }] },
          cause: e,
        });
      },
      MZ011: (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message), cause: e }),
      P0002: (e) => new AppError("NOT_FOUND", { message: "Template not found.", cause: e }),
      MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    },
  });
}

export interface TemplateText {
  subject: string;
  body: string;
}

// ── A business's own texts ─────────────────────────────────────────────────

export interface CustomerTemplate {
  eventKey: string;
  channel: NotificationChannel;
  locale: string;
  label: string;
  description: string;
  /** The {{variables}} its text may use. */
  variables: string[];
  /** The platform's text, used unless the business has its own. */
  default: TemplateText;
  /** The business's own text; null: the default is used. */
  custom: (TemplateText & { updatedAt: string }) | null;
}

const text = z.object({ subject: z.string(), body: z.string() });
const listSchema = z.array(
  z.object({
    event_key: z.string(),
    channel: z.enum(NOTIFICATION_CHANNELS),
    locale: z.string(),
    variables: z.array(z.string()),
    default: text,
    custom: text.extend({ updated_at: z.string() }).nullable(),
  }),
);

export async function listNotificationTemplates(
  client: Client,
  tenantId: string,
): Promise<CustomerTemplate[]> {
  const { data, error } = await client.rpc("list_notification_templates", {
    p_tenant_id: tenantId,
  });
  if (error) throw templateError(error);
  return listSchema.parse(data).map((row) => {
    const known = CUSTOMER_TEMPLATES.find(
      (t) => t.eventKey === row.event_key && t.channel === row.channel,
    );
    return {
      eventKey: row.event_key,
      channel: row.channel,
      locale: row.locale,
      label: known?.label ?? row.event_key,
      description: known?.description ?? "",
      variables: row.variables,
      default: row.default,
      custom: row.custom
        ? { subject: row.custom.subject, body: row.custom.body, updatedAt: row.custom.updated_at }
        : null,
    };
  });
}

async function templateEntry(
  client: Client,
  tenantId: string,
  eventKey: string,
  channel: string,
  locale: string,
): Promise<CustomerTemplate> {
  const entry = (await listNotificationTemplates(client, tenantId)).find(
    (t) => t.eventKey === eventKey && t.channel === channel && t.locale === locale,
  );
  if (!entry) throw new AppError("NOT_FOUND", { message: "Template not found." });
  return entry;
}

/** The business's own text for a message, used from now on (messages already queued too). */
export async function saveNotificationTemplate(
  client: Client,
  tenantId: string,
  eventKey: string,
  channel: NotificationChannel,
  input: NotificationTemplateInput,
): Promise<CustomerTemplate> {
  const { error } = await client.rpc("save_notification_template", {
    p_tenant_id: tenantId,
    p_event_key: eventKey,
    p_channel: channel,
    p_locale: input.locale,
    p_subject: input.subject,
    p_body: input.body,
  });
  if (error) throw templateError(error);
  return templateEntry(client, tenantId, eventKey, channel, input.locale);
}

/** Back to the platform's text. */
export async function resetNotificationTemplate(
  client: Client,
  tenantId: string,
  eventKey: string,
  channel: NotificationChannel,
  locale: string,
): Promise<CustomerTemplate> {
  const { error } = await client.rpc("reset_notification_template", {
    p_tenant_id: tenantId,
    p_event_key: eventKey,
    p_channel: channel,
    p_locale: locale,
  });
  if (error) throw templateError(error);
  return templateEntry(client, tenantId, eventKey, channel, locale);
}

// ── The platform's templates (Super Admins) ────────────────────────────────

export interface PlatformTemplate {
  id: string;
  eventKey: string;
  channel: NotificationChannel;
  locale: string;
  subject: string;
  body: string;
  /** MSG91's template id, or the WhatsApp template's name (SMS, WhatsApp). */
  providerTemplateId: string | null;
  isActive: boolean;
  variables: string[];
  /** How many businesses use their own text instead. */
  overrides: number;
  updatedAt: string;
  updatedByEmail: string | null;
}

const platformSchema = z.array(
  z.object({
    id: z.string(),
    event_key: z.string(),
    channel: z.enum(NOTIFICATION_CHANNELS),
    locale: z.string(),
    subject: z.string(),
    body: z.string(),
    provider_template_id: z.string().nullable(),
    is_active: z.boolean(),
    variables: z.array(z.string()),
    overrides: z.number(),
    updated_at: z.string(),
    updated_by_email: z.string().nullable(),
  }),
);

export async function adminListNotificationTemplates(client: Client): Promise<PlatformTemplate[]> {
  const { data, error } = await client.rpc("admin_list_notification_templates");
  if (error) throw templateError(error);
  return platformSchema.parse(data).map((row) => ({
    id: row.id,
    eventKey: row.event_key,
    channel: row.channel,
    locale: row.locale,
    subject: row.subject,
    body: row.body,
    providerTemplateId: row.provider_template_id,
    isActive: row.is_active,
    variables: row.variables,
    overrides: row.overrides,
    updatedAt: row.updated_at,
    updatedByEmail: row.updated_by_email,
  }));
}

/** Changes a platform template (text, registration, on or off), with a reason; audited. */
export async function adminSaveNotificationTemplate(
  client: Client,
  templateId: string,
  input: PlatformTemplateInput,
): Promise<void> {
  const { error } = await client.rpc("admin_save_notification_template", {
    p_template_id: templateId,
    p_subject: input.subject,
    p_body: input.body,
    p_provider_template_id: input.providerTemplateId ?? "",
    p_is_active: input.isActive,
    p_reason: input.reason,
  });
  if (error) throw templateError(error);
}
