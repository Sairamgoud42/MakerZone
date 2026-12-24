/**
 * Task 10.4: delivery reports end to end. Each report is signed as its
 * provider signs it, posted to the real route and applied to the real
 * database. Nothing calls Resend, MSG91 or Meta. (The status rules,
 * reminders and consent in detail: pgTAP 078.)
 *
 *   Lark has a customer, Meera, who agreed to WhatsApp. It has sent her an
 *   email, an SMS and a WhatsApp message; each provider reports back.
 */
import { createHmac, randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as resendWebhook } from "@/app/api/webhooks/resend/route";
import { POST as smsWebhook } from "@/app/api/webhooks/sms/route";
import { GET as whatsAppCheck, POST as whatsAppWebhook } from "@/app/api/webhooks/whatsapp/route";

import { INTEGRATION, adminClient, call, createUser, slug, userClient } from "./support";

// Read when the routes' modules load, so set before the imports above run.
const { RESEND_KEY, MSG91_TOKEN, APP_SECRET, VERIFY_TOKEN } = vi.hoisted(() => {
  const RESEND_KEY = Buffer.from("integration-resend-signing-key-10-4");
  const MSG91_TOKEN = "integration-msg91-token-10-4-abcdef";
  const APP_SECRET = "integration-meta-app-secret-10-4";
  const VERIFY_TOKEN = "integration-verify-token-10-4";
  vi.stubEnv("RESEND_WEBHOOK_SECRET", `whsec_${RESEND_KEY.toString("base64")}`);
  vi.stubEnv("MSG91_WEBHOOK_TOKEN", MSG91_TOKEN);
  vi.stubEnv("WHATSAPP_APP_SECRET", APP_SECRET);
  vi.stubEnv("WHATSAPP_WEBHOOK_VERIFY_TOKEN", VERIFY_TOKEN);
  // Only this number's events are read (no access token: nothing is sent).
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "1065403522");
  return { RESEND_KEY, MSG91_TOKEN, APP_SECRET, VERIFY_TOKEN };
});

type Body = Record<string, unknown>;
const unix = () => Math.floor(Date.now() / 1000);

// ── What the providers send ────────────────────────────────────────────────
function resend(type: string, emailId: string, svixId = `msg_${randomUUID()}`, data: Body = {}) {
  const body = {
    type,
    created_at: new Date().toISOString(),
    data: { email_id: emailId, to: ["meera@example.com"], ...data },
  };
  const timestamp = String(unix());
  const signature = createHmac("sha256", RESEND_KEY)
    .update(`${svixId}.${timestamp}.${JSON.stringify(body)}`)
    .digest("base64");
  return call(resendWebhook, "/api/webhooks/resend", {
    method: "POST",
    body,
    headers: {
      "svix-id": svixId,
      "svix-timestamp": timestamp,
      "svix-signature": `v1,${signature}`,
    },
  });
}

function whatsApp(value: Body, secret = APP_SECRET) {
  const body = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          { field: "messages", value: { metadata: { phone_number_id: "1065403522" }, ...value } },
        ],
      },
    ],
  };
  const signature = createHmac("sha256", secret).update(JSON.stringify(body)).digest("hex");
  return call(whatsAppWebhook, "/api/webhooks/whatsapp", {
    method: "POST",
    body,
    headers: { "x-hub-signature-256": `sha256=${signature}` },
  });
}

function msg91(requestId: string, status: string, desc: string, token = MSG91_TOKEN) {
  return call(smsWebhook, `/api/webhooks/sms?token=${token}`, {
    method: "POST",
    body: [{ requestId, report: [{ number: "919812345670", status, desc }] }],
  });
}

describe.skipIf(!INTEGRATION)("delivery webhooks", () => {
  const admin = adminClient();
  let lark: string, meera: string;
  const ids = {
    email: `re-${randomUUID()}`,
    sms: randomUUID().replaceAll("-", ""),
    wa: `wamid.${randomUUID()}`,
  };
  const notifications: Record<string, string> = {};

  const statusOf = async (id: string) => {
    const { data, error } = await admin
      .from("notifications")
      .select("status, last_error")
      .eq("id", id)
      .single();
    if (error) throw error;
    return data;
  };
  const consent = async (channel: string) => {
    const { data, error } = await admin
      .from("notification_preferences")
      .select("enabled, source")
      .eq("tenant_id", lark)
      .eq("customer_id", meera)
      .eq("channel", channel)
      .is("event_key", null)
      .maybeSingle();
    if (error) throw error;
    return data;
  };

  beforeAll(async () => {
    const owner = await createUser("lark-owner");
    const created = await userClient(owner.token).rpc("provision_tenant", {
      p_slug: slug("lark"),
      p_legal_name: "Lark",
      p_display_name: "Lark",
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    lark = created.data;

    const customer = await admin
      .from("customers")
      .insert({
        tenant_id: lark,
        full_name: "Meera",
        email: "meera@example.com",
        phone_e164: "+919812345670",
      })
      .select("id")
      .single();
    if (customer.error) throw customer.error;
    meera = customer.data.id;
    const agreed = await admin.from("notification_preferences").insert({
      tenant_id: lark,
      customer_id: meera,
      channel: "whatsapp",
      enabled: true,
      source: "staff",
    });
    if (agreed.error) throw agreed.error;

    // What the dispatcher left behind: sent, with each provider's id.
    for (const [channel, providerId] of [
      ["email", ids.email],
      ["sms", ids.sms],
      ["whatsapp", ids.wa],
    ] as const) {
      const sent = await admin
        .from("notifications")
        .insert({
          tenant_id: lark,
          event_key: "booking.received",
          channel,
          recipient_email: channel === "email" ? "meera@example.com" : null,
          recipient_phone: channel === "email" ? null : "+919812345670",
          status: "sent",
          sent_at: new Date().toISOString(),
          provider_message_id: providerId,
        })
        .select("id")
        .single();
      if (sent.error) throw sent.error;
      notifications[channel] = sent.data.id;
    }
  });

  it("Resend: applies a signed delivery once, refuses an unsigned one", async () => {
    const svixId = `msg_${randomUUID()}`;
    const first = await resend("email.delivered", ids.email, svixId);
    expect(first.status).toBe(200);
    expect(first.json).toEqual({ received: true, applied: 1, ignored: 0, duplicates: 0 });
    expect(await statusOf(notifications.email!)).toMatchObject({ status: "delivered" });

    const again = await resend("email.delivered", ids.email, svixId);
    expect(again.json).toMatchObject({ applied: 0, duplicates: 1 });

    const stored = await admin
      .from("webhook_events")
      .select("status, event_type")
      .eq("provider", "resend")
      .eq("event_id", svixId);
    expect(stored.data).toEqual([{ status: "processed", event_type: "email.delivered" }]);

    const forged = await call(resendWebhook, "/api/webhooks/resend", {
      method: "POST",
      body: { type: "email.bounced", data: { email_id: ids.email } },
      headers: {
        "svix-id": "msg_forged",
        "svix-timestamp": String(unix()),
        "svix-signature": "v1,AAAA",
      },
    });
    expect(forged.status).toBe(401);
    const none = await admin.from("webhook_events").select("id").eq("event_id", "msg_forged");
    expect(none.data).toEqual([]);
  });

  it("Resend: a bounce, then a spam complaint withdraws Meera's email consent", async () => {
    const bounce = await resend("email.bounced", ids.email, undefined, {
      bounce: { type: "Permanent", subType: "General", message: "Mailbox full" },
    });
    expect(bounce.json).toMatchObject({ applied: 1 });
    expect(await statusOf(notifications.email!)).toEqual({
      status: "bounced",
      last_error: "Permanent / General: Mailbox full",
    });

    const complaint = await resend("email.complained", ids.email);
    expect(complaint.json).toMatchObject({ applied: 1 });
    expect(await consent("email")).toEqual({ enabled: false, source: "reply" });
  });

  it("WhatsApp: answers Meta's subscription check only with the right token", async () => {
    const check = (token: string) =>
      call(
        whatsAppCheck,
        `/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=1158201444`,
      );
    const ok = await check(VERIFY_TOKEN);
    expect(ok.status).toBe(200);
    expect(ok.text).toBe("1158201444");
    expect((await check("wrong-token")).status).toBe(403);
  });

  it("WhatsApp: a read status delivers; a STOP reply withdraws consent", async () => {
    const read = await whatsApp({
      statuses: [
        { id: ids.wa, status: "read", timestamp: String(unix()), recipient_id: "919812345670" },
      ],
    });
    expect(read.json).toEqual({ received: true, applied: 1, ignored: 0, duplicates: 0 });
    expect(await statusOf(notifications.whatsapp!)).toMatchObject({ status: "delivered" });

    expect(await consent("whatsapp")).toEqual({ enabled: true, source: "staff" });
    const stop = await whatsApp({
      messages: [
        {
          from: "919812345670",
          id: `wamid.in-${randomUUID()}`,
          timestamp: String(unix()),
          type: "text",
          text: { body: "STOP" },
        },
      ],
    });
    expect(stop.json).toMatchObject({ applied: 1 });
    expect(await consent("whatsapp")).toEqual({ enabled: false, source: "reply" });

    const forged = await whatsApp({ statuses: [] }, "another-app-secret");
    expect(forged.status).toBe(401);
  });

  it("MSG91: applies a report sent with the token; refuses a wrong token", async () => {
    expect((await msg91(ids.sms, "1", "DELIVERED", "wrong-token")).status).toBe(401);
    const delivered = await msg91(ids.sms, "1", "DELIVERED");
    expect(delivered.status).toBe(200);
    expect(delivered.json).toMatchObject({ applied: 1 });
    expect(await statusOf(notifications.sms!)).toMatchObject({ status: "delivered" });
  });

  it("asks for a recent report about a message not saved yet to be sent again", async () => {
    const svixId = `msg_${randomUUID()}`;
    const early = await resend("email.delivered", `re-${randomUUID()}`, svixId);
    expect(early.status).toBe(500);
    const stored = await admin
      .from("webhook_events")
      .select("status, last_error")
      .eq("provider", "resend")
      .eq("event_id", svixId)
      .single();
    expect(stored.data).toEqual({ status: "failed", last_error: "no message has this id yet" });
  });
});
