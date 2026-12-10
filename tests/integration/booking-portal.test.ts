/**
 * Task 7.11: the public booking portal, through the real routes and
 * PostgREST. The proxy's host resolution is stood in for by the header it
 * sets (x-mz-site-tenant-id); without a TURNSTILE_SECRET_KEY there is no
 * CAPTCHA, and without a client IP no per-IP limit. (Rules, customers and
 * rate limits in detail: pgTAP 065.)
 *
 *   Tara owns "Fern" (Main): Asha cuts hair there every day 09:00–18:00.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as getOffer, POST as book } from "@/app/api/public/booking/route";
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

describe.skipIf(!INTEGRATION)("booking portal", () => {
  let tara: TestUser;
  let fern: string, main: string, cut: string, asha: string;

  beforeAll(async () => {
    tara = await createUser("tara-portal");
    const created = await userClient(tara.token).rpc("provision_tenant", {
      p_slug: slug("fern-portal"),
      p_legal_name: "Fern",
      p_display_name: "Fern",
      p_business_type: "salon",
      p_timezone: "Asia/Kolkata",
    });
    if (created.error) throw created.error;
    fern = created.data;
    const admin = adminClient();
    const branch = await admin
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", fern)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    await admin.from("tenant_branches").update({ timezone: null }).eq("id", main);

    const service = await admin
      .from("services")
      .insert({ tenant_id: fern, name: "Cut", duration_min: 30, price: 400 })
      .select("id")
      .single();
    if (service.error) throw service.error;
    cut = service.data.id;
    const staff = await admin
      .from("staff")
      .insert({ tenant_id: fern, display_name: "Asha" })
      .select("id")
      .single();
    if (staff.error) throw staff.error;
    asha = staff.data.id;
    for (const insert of [
      admin.from("staff_branches").insert({ tenant_id: fern, staff_id: asha, branch_id: main }),
      admin.from("staff_services").insert({ tenant_id: fern, staff_id: asha, service_id: cut }),
      admin.from("staff_availability").insert(
        [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          tenant_id: fern,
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
  });

  const site = () => ({ headers: { "x-mz-site-tenant-id": fern } });
  const offer = () => call(getOffer, "/api/public/booking", site());
  const slots = () =>
    call(
      getSlots,
      `/api/public/booking/slots?branchId=${main}&serviceId=${cut}&date=${DAY}`,
      site(),
    );
  const request = (startAt: string, extra: Record<string, unknown> = {}) => ({
    branchId: main,
    serviceId: cut,
    startAt,
    name: "Ravi Kumar",
    phone: "98000 00001",
    email: "ravi@example.com",
    ...extra,
  });

  it("is closed until the business turns online booking on", async () => {
    expect((await offer()).status).toBe(404);
    expect((await slots()).status).toBe(404);

    const on = await call(putPolicy, "/api/v1/booking-policies/business", {
      token: tara.token,
      tenantId: fern,
      method: "PUT",
      params: { scope: "business" },
      body: { onlineBooking: true },
    });
    expect(on.status).toBe(200);
    expect(on.json).toMatchObject({ onlineBooking: true, version: 1 });

    const res = await offer();
    expect(res.status).toBe(200);
    expect(res.json.data).toMatchObject({
      name: "Fern",
      branches: [
        {
          id: main,
          timeZone: "Asia/Kolkata",
          services: [
            { id: cut, name: "Cut", durationMin: 30, staff: [{ id: asha, name: "Asha" }] },
          ],
        },
      ],
    });
  });

  it("is not served away from the business's own host", async () => {
    expect((await call(getOffer, "/api/public/booking")).status).toBe(404);
  });

  it("offers free times and books one, once", async () => {
    const free = await slots();
    expect(free.status).toBe(200);
    const ten = (free.json.data as { startAt: string; localStart: string }[]).find(
      (s) => s.localStart === `${DAY}T10:00:00`,
    );
    expect(ten).toBeDefined();

    const body = request(ten!.startAt, { idempotencyKey: `portal-${fern.slice(0, 8)}` });
    const first = await call(book, "/api/public/booking", { ...site(), method: "POST", body });
    expect(first.status).toBe(201);
    expect(first.json.data).toMatchObject({ status: "booked", staffName: "Asha" });
    const again = await call(book, "/api/public/booking", { ...site(), method: "POST", body });
    expect(again.status).toBe(201);
    expect(again.json.data).toEqual(first.json.data);

    const id = (first.json.data as { id: string }).id;
    const stored = await adminClient()
      .from("appointments")
      .select("source, status, customers(full_name, phone_e164, source)")
      .eq("id", id)
      .single();
    expect(stored.data).toEqual({
      source: "online",
      status: "booked",
      customers: { full_name: "Ravi Kumar", phone_e164: "+919800000001", source: "booking" },
    });

    const taken = await call(book, "/api/public/booking", {
      ...site(),
      method: "POST",
      body: request(ten!.startAt, { phone: "+919800000009", name: "Anu" }),
    });
    expect(taken.status).toBe(409);
    expect(taken.json.error).toMatchObject({
      code: "SLOT_UNAVAILABLE",
      message: "That time has just been taken. Please choose another time.",
    });
    const after = await slots();
    expect(
      (after.json.data as { localStart: string }[]).some((s) => s.localStart === `${DAY}T10:00:00`),
    ).toBe(false);
  });

  it("refuses bad requests with field problems", async () => {
    const res = await call(book, "/api/public/booking", {
      ...site(),
      method: "POST",
      body: request(`${DAY}T11:00:00+05:30`, { phone: "12" }),
    });
    expect(res.status).toBe(422);
    expect(res.json.error).toMatchObject({
      code: "VALIDATION_FAILED",
      details: { issues: [{ path: "phone" }] },
    });
  });
});
