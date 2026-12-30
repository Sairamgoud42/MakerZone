/**
 * Task 10.3: a business's own texts for the emails its customers get,
 * through the real API and PostgREST. (The dispatcher using them, the
 * platform's templates and registering SMS/WhatsApp are covered by pgTAP 077.)
 *
 *   Tara owns "Fern". Uma owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as listTemplates } from "@/app/api/v1/notification-templates/route";
import {
  DELETE as resetTemplate,
  PUT as saveTemplate,
} from "@/app/api/v1/notification-templates/[eventKey]/[channel]/route";

import { INTEGRATION, call, createUser, slug, userClient, type TestUser } from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

interface Entry {
  eventKey: string;
  channel: string;
  locale: string;
  variables: string[];
  default: { subject: string; body: string };
  custom: { subject: string; body: string; updatedAt: string } | null;
}

describe.skipIf(!INTEGRATION)("notification templates", () => {
  let tara: TestUser, uma: TestUser;
  let fern: string, umas: string;
  const reminder = "/api/v1/notification-templates/appointment.reminder/email";
  const reminderParams = { eventKey: "appointment.reminder", channel: "email" };

  const provision = async (user: TestUser, name: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(name.toLowerCase()),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    return created.data;
  };

  beforeAll(async () => {
    [tara, uma] = await Promise.all([createUser("tara"), createUser("uma")]);
    [fern, umas] = await Promise.all([provision(tara, "Fern"), provision(uma, "Umas")]);
  });

  it("lists the emails customers get, on their default text", async () => {
    const res = await call(listTemplates, "/api/v1/notification-templates", {
      token: tara.token,
      tenantId: fern,
    });
    expect(res.status).toBe(200);
    const data = res.json.data as Entry[];
    expect(data.map((e) => [e.eventKey, e.channel, e.locale, e.custom])).toEqual([
      ["appointment.reminder", "email", "en", null],
      ["booking.received", "email", "en", null],
      // Birthdays and reminders (Task 11.10).
      ["customer.anniversary", "email", "en", null],
      ["customer.birthday", "email", "en", null],
      ["customer.revisit", "email", "en", null],
    ]);
    expect(data[0].variables).toEqual(expect.arrayContaining(["business_name", "customer_name"]));
    expect(data[0].default.subject).toBeTruthy();
  });

  it("saves the business's own text, refuses what can't be sent, and goes back", async () => {
    const as = { token: tara.token, tenantId: fern, params: reminderParams };
    const saved = await call(saveTemplate, reminder, {
      ...as,
      method: "PUT",
      body: { subject: "See you {{date}}", body: "Dear {{customer_name}}, see you at {{time}}." },
    });
    expect(saved.status).toBe(200);
    expect((saved.json.data as Entry).custom).toMatchObject({
      subject: "See you {{date}}",
      updatedAt: expect.any(String),
    });

    const unknown = await call(saveTemplate, reminder, {
      ...as,
      method: "PUT",
      body: { subject: "Hi", body: "Use {{discount_code}}" },
    });
    expect(unknown.status).toBe(422);
    expect(unknown.json.error).toMatchObject({
      code: "VALIDATION_FAILED",
      details: {
        issues: [
          {
            path: "body",
            message: expect.stringMatching(/^\{\{discount_code\}\} isn't available/),
          },
        ],
      },
    });

    const welcome = await call(
      saveTemplate,
      "/api/v1/notification-templates/tenant.welcome/email",
      {
        ...as,
        params: { eventKey: "tenant.welcome", channel: "email" },
        method: "PUT",
        body: { subject: "Hi", body: "Hello" },
      },
    );
    expect(welcome.status).toBe(422);

    // Uma's business still has the default.
    const hers = await call(listTemplates, "/api/v1/notification-templates", {
      token: uma.token,
      tenantId: umas,
    });
    expect((hers.json.data as Entry[])[0].custom).toBeNull();

    const reset = await call(resetTemplate, `${reminder}?locale=en`, { ...as, method: "DELETE" });
    expect(reset.status).toBe(200);
    expect((reset.json.data as Entry).custom).toBeNull();
  });

  it("keeps a business's texts to itself", async () => {
    const read = await call(listTemplates, "/api/v1/notification-templates", {
      token: uma.token,
      tenantId: fern,
    });
    expect(read.status).toBe(403);
    const write = await call(saveTemplate, reminder, {
      token: uma.token,
      tenantId: fern,
      params: reminderParams,
      method: "PUT",
      body: { subject: "Hi", body: "Hello" },
    });
    expect(write.status).toBe(403);
  });
});
