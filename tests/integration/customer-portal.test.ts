/**
 * Task 10.8: the customer portal, through the real routes and PostgREST: a
 * code to the number a customer booked with, the session cookie, their
 * bookings, cancelling online, signing out. The proxy's host resolution is
 * stood in for by the header it sets (x-mz-site-tenant-id); without a
 * TURNSTILE_SECRET_KEY there is no CAPTCHA, and without a client IP no
 * per-IP limit. The code is read from the queued email (sending happens
 * after the response, which is stood in for). (Every rule in detail: pgTAP 082.)
 *
 *   Lina owns "Sage" (Main): Asha cuts hair there every day 09:00–18:00.
 *   Omar owns "Other", another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as logout } from "@/app/api/public/customer/logout/route";
import { POST as sendCode } from "@/app/api/public/customer/otp/send/route";
import { POST as verifyCode } from "@/app/api/public/customer/otp/verify/route";
import { POST as cancelMine } from "@/app/api/public/me/bookings/[id]/cancel/route";
import { GET as myBookings } from "@/app/api/public/me/bookings/route";
import { POST as book } from "@/app/api/public/booking/route";
import { GET as getSlots } from "@/app/api/public/booking/slots/route";
import { PUT as putPolicy } from "@/app/api/v1/booking-policies/[scope]/route";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

/** The local date 14 days from now at the branch (Asia/Kolkata). */
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
  new Date(Date.now() + 14 * 86_400_000),
);

describe.skipIf(!INTEGRATION)("customer portal", () => {
  let lina: TestUser;
  let sage: string, other: string, main: string, cut: string, asha: string;
  let booked: string;
  let cookie: string;

  beforeAll(async () => {
    lina = await createUser("lina-portal");
    const created = await userClient(lina.token).rpc("provision_tenant", {
      p_slug: slug("sage-portal"),
      p_legal_name: "Sage",
      p_display_name: "Sage",
      p_business_type: "salon",
      p_timezone: "Asia/Kolkata",
    });
    if (created.error) throw created.error;
    sage = created.data;
    const omar = await createUser("omar-portal");
    const second = await userClient(omar.token).rpc("provision_tenant", {
      p_slug: slug("sage-other"),
      p_legal_name: "Other",
      p_display_name: "Other",
      p_business_type: "salon",
      p_timezone: "Asia/Kolkata",
    });
    if (second.error) throw second.error;
    other = second.data;

    const admin = adminClient();
    const branch = await admin
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", sage)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    await admin.from("tenant_branches").update({ timezone: null }).eq("id", main);
    const service = await admin
      .from("services")
      .insert({ tenant_id: sage, name: "Cut", duration_min: 30, price: 400 })
      .select("id")
      .single();
    if (service.error) throw service.error;
    cut = service.data.id;
    const staff = await admin
      .from("staff")
      .insert({ tenant_id: sage, display_name: "Asha" })
      .select("id")
      .single();
    if (staff.error) throw staff.error;
    asha = staff.data.id;
    for (const insert of [
      admin.from("staff_branches").insert({ tenant_id: sage, staff_id: asha, branch_id: main }),
      admin.from("staff_services").insert({ tenant_id: sage, staff_id: asha, service_id: cut }),
      admin.from("staff_availability").insert(
        [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          tenant_id: sage,
          staff_id: asha,
          branch_id: main,
          weekday,
          start_time: "09:00",
          end_time: "18:00",
        })),
      ),
    ]) {
      const { error } = await insert;
      if (error) throw error;
    }

    const on = await call(putPolicy, "/api/v1/booking-policies/business", {
      token: lina.token,
      tenantId: sage,
      method: "PUT",
      params: { scope: "business" },
      body: { onlineBooking: true },
    });
    if (on.status !== 200) throw new Error(`booking policy: ${on.status}`);
    const free = await call(
      getSlots,
      `/api/public/booking/slots?branchId=${main}&serviceId=${cut}&date=${DAY}`,
      site(),
    );
    const ten = (free.json.data as { startAt: string; localStart: string }[]).find(
      (s) => s.localStart === `${DAY}T10:00:00`,
    );
    if (!ten) throw new Error("no 10:00 slot");
    const made = await call(book, "/api/public/booking", {
      ...site(),
      method: "POST",
      body: {
        branchId: main,
        serviceId: cut,
        startAt: ten.startAt,
        name: "Kiran Rao",
        phone: "98000 00001",
        email: "kiran@example.com",
      },
    });
    if (made.status !== 201) throw new Error(`booking: ${made.status}`);
    booked = (made.json.data as { id: string }).id;
  });

  function site(tenantId = sage, extra: Record<string, string> = {}) {
    return { headers: { "x-mz-site-tenant-id": tenantId, ...extra } };
  }
  const signedIn = (tenantId = sage) => site(tenantId, { cookie });

  async function lastCode(): Promise<string> {
    const { data, error } = await adminClient()
      .from("notifications")
      .select("payload, recipient_email")
      .eq("tenant_id", sage)
      .eq("event_key", "customer.login_code")
      .order("created_at", { ascending: false })
      .limit(1)
      .single();
    if (error) throw error;
    expect(data.recipient_email).toBe("kiran@example.com");
    return (data.payload as { code: string }).code;
  }

  it("sends a code only to a customer's number, answering the same for any", async () => {
    const stranger = await call(sendCode, "/api/public/customer/otp/send", {
      ...site(),
      method: "POST",
      body: { phone: "98111 11111" },
    });
    expect(stranger.status).toBe(202);
    expect(stranger.json).toEqual({ data: { sent: true } });
    const { count } = await adminClient()
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", sage)
      .eq("event_key", "customer.login_code");
    expect(count).toBe(0);

    const kiran = await call(sendCode, "/api/public/customer/otp/send", {
      ...site(),
      method: "POST",
      body: { phone: "+91 98000 00001" },
    });
    expect(kiran.status).toBe(202);
    expect(kiran.json).toEqual(stranger.json);
    expect(await lastCode()).toMatch(/^[0-9]{6}$/);
  });

  it("is not served away from the business's own host", async () => {
    const res = await call(sendCode, "/api/public/customer/otp/send", {
      method: "POST",
      body: { phone: "98000 00001" },
    });
    expect(res.status).toBe(404);
  });

  it("signs in with the code, setting the session cookie", async () => {
    const code = await lastCode();
    const wrong = await call(verifyCode, "/api/public/customer/otp/verify", {
      ...site(),
      method: "POST",
      body: { phone: "98000 00001", code: code === "000000" ? "111111" : "000000" },
    });
    expect(wrong.status).toBe(422);
    expect(wrong.headers.get("set-cookie")).toBeNull();

    const res = await call(verifyCode, "/api/public/customer/otp/verify", {
      ...site(),
      method: "POST",
      body: { phone: "98000 00001", code },
    });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ data: { name: "Kiran Rao" } });
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/^mz_customer=[0-9a-f]{64}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax/);
    cookie = set.split(";")[0]!;

    const again = await call(verifyCode, "/api/public/customer/otp/verify", {
      ...site(),
      method: "POST",
      body: { phone: "98000 00001", code },
    });
    expect(again.status).toBe(422);
  });

  it("lists the customer's bookings, at this business only", async () => {
    const res = await call(myBookings, "/api/public/me/bookings", signedIn());
    expect(res.status).toBe(200);
    expect(res.json.data).toMatchObject({
      customer: { name: "Kiran Rao", phone: "+919800000001", email: "kiran@example.com" },
      bookings: [
        {
          id: booked,
          status: "booked",
          localStart: `${DAY}T10:00:00`,
          branchName: expect.any(String),
          staffName: "Asha",
          services: "Cut",
          total: 400,
          currency: "INR",
          deposit: null,
          cancel: { allowed: true, refund: null, reason: null },
        },
      ],
    });

    expect((await call(myBookings, "/api/public/me/bookings", signedIn(other))).status).toBe(401);
    expect((await call(myBookings, "/api/public/me/bookings", site())).status).toBe(401);
  });

  it("cancels a booking online, telling the team", async () => {
    const res = await call(cancelMine, `/api/public/me/bookings/${booked}/cancel`, {
      ...signedIn(),
      method: "POST",
      params: { id: booked },
      body: { reason: "Feeling unwell" },
    });
    expect(res.status).toBe(200);
    expect(res.json.data).toMatchObject({ id: booked, status: "cancelled" });

    const stored = await adminClient()
      .from("appointments")
      .select("status, cancelled_reason")
      .eq("id", booked)
      .single();
    expect(stored.data).toEqual({ status: "cancelled", cancelled_reason: "Feeling unwell" });
    const told = await adminClient()
      .from("notifications")
      .select("recipient_user_id")
      .eq("tenant_id", sage)
      .eq("event_key", "booking.cancelled_online");
    expect(told.data).toContainEqual({ recipient_user_id: lina.id });

    const again = await call(cancelMine, `/api/public/me/bookings/${booked}/cancel`, {
      ...signedIn(),
      method: "POST",
      params: { id: booked },
      body: {},
    });
    expect(again.status).toBe(409);
  });

  it("signs out", async () => {
    const res = await call(logout, "/api/public/customer/logout", {
      ...signedIn(),
      method: "POST",
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toMatch(/^mz_customer=; Path=\/; Max-Age=0; HttpOnly/);
    expect((await call(myBookings, "/api/public/me/bookings", signedIn())).status).toBe(401);
  });
});
