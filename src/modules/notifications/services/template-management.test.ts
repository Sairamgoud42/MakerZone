import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import {
  adminListNotificationTemplates,
  adminSaveNotificationTemplate,
  listNotificationTemplates,
  saveNotificationTemplate,
} from "./template-management";

const LIST = [
  {
    event_key: "appointment.reminder",
    channel: "email",
    locale: "en",
    variables: ["app_url", "business_name", "customer_name"],
    default: { subject: "Reminder", body: "Hi {{customer_name}}" },
    custom: {
      subject: "See you",
      body: "Dear {{customer_name}}",
      updated_at: "2026-12-23T10:00:00Z",
    },
  },
];

function client(rpcs: Record<string, { data: unknown; error: unknown }>) {
  const rpc = vi.fn(async (fn: string) => rpcs[fn] ?? { data: null, error: null });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
}

describe("a business's own texts", () => {
  it("lists them with their labels", async () => {
    const c = client({ list_notification_templates: { data: LIST, error: null } });
    expect(await listNotificationTemplates(c.client, "t-1")).toEqual([
      {
        eventKey: "appointment.reminder",
        channel: "email",
        locale: "en",
        label: "Appointment reminder",
        description: "Sent before each appointment, as set in the booking rules.",
        variables: ["app_url", "business_name", "customer_name"],
        default: { subject: "Reminder", body: "Hi {{customer_name}}" },
        custom: {
          subject: "See you",
          body: "Dear {{customer_name}}",
          updatedAt: "2026-12-23T10:00:00Z",
        },
      },
    ]);
  });

  it("saves one and returns it as listed", async () => {
    const c = client({ list_notification_templates: { data: LIST, error: null } });
    const saved = await saveNotificationTemplate(c.client, "t-1", "appointment.reminder", "email", {
      locale: "en",
      subject: "See you",
      body: "Dear {{customer_name}}",
    });
    expect(c.rpc).toHaveBeenCalledWith("save_notification_template", {
      p_tenant_id: "t-1",
      p_event_key: "appointment.reminder",
      p_channel: "email",
      p_locale: "en",
      p_subject: "See you",
      p_body: "Dear {{customer_name}}",
    });
    expect(saved.custom?.subject).toBe("See you");
  });

  it("puts the database's reason on the field it is about", async () => {
    const c = client({
      save_notification_template: {
        data: null,
        error: {
          code: "22023",
          message: "body: {{code}} isn't available in this message; use {{app_url}}",
        },
      },
    });
    await expect(
      saveNotificationTemplate(c.client, "t-1", "appointment.reminder", "email", {
        locale: "en",
        subject: "Hi",
        body: "{{code}}",
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message: "{{code}} isn't available in this message; use {{app_url}}.",
      details: {
        issues: [
          { path: "body", message: "{{code}} isn't available in this message; use {{app_url}}." },
        ],
      },
    });
  });
});

describe("the platform's templates", () => {
  it("lists them", async () => {
    const c = client({
      admin_list_notification_templates: {
        data: [
          {
            id: "tpl-1",
            event_key: "appointment.reminder",
            channel: "sms",
            locale: "en",
            subject: "Appointment reminder",
            body: "Hi {{customer_name}}",
            provider_template_id: null,
            is_active: true,
            variables: ["customer_name"],
            overrides: 0,
            updated_at: "2026-12-23T10:00:00Z",
            updated_by_email: null,
          },
        ],
        error: null,
      },
    });
    expect(await adminListNotificationTemplates(c.client)).toEqual([
      expect.objectContaining({
        id: "tpl-1",
        channel: "sms",
        providerTemplateId: null,
        overrides: 0,
      }),
    ]);
  });

  it("sends a missing registration as empty, and names the field of a refusal", async () => {
    const c = client({
      admin_save_notification_template: {
        data: null,
        error: {
          code: "22023",
          message: "provider_template_id: only SMS and WhatsApp templates are registered",
        },
      },
    });
    await expect(
      adminSaveNotificationTemplate(c.client, "tpl-1", {
        subject: "Hi",
        body: "Hello",
        providerTemplateId: null,
        isActive: true,
        reason: "typo",
      }),
    ).rejects.toMatchObject({
      details: { issues: [{ path: "providerTemplateId" }] },
    });
    expect(c.rpc).toHaveBeenCalledWith(
      "admin_save_notification_template",
      expect.objectContaining({ p_provider_template_id: "", p_is_active: true, p_reason: "typo" }),
    );
  });

  it("reports a template that isn't there, and a missing reason", async () => {
    const missing = client({
      admin_save_notification_template: { data: null, error: { code: "P0002", message: "x" } },
    });
    const input = {
      subject: "Hi",
      body: "Hello",
      providerTemplateId: null,
      isActive: true,
      reason: "",
    };
    await expect(
      adminSaveNotificationTemplate(missing.client, "tpl-1", input),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const noReason = client({
      admin_save_notification_template: {
        data: null,
        error: { code: "MZ011", message: "give a reason (3–500 characters)" },
      },
    });
    await expect(
      adminSaveNotificationTemplate(noReason.client, "tpl-1", input),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message: "Give a reason (3–500 characters).",
    });
  });
});
