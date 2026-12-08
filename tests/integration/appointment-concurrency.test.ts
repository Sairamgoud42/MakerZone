/**
 * Task 7.13: requests at the same moment, through the real API and database. Each test sends
 * several at once and checks which get through, what the others are told and what the database
 * holds afterwards. (The lock they take and the exclusion constraints' edges: pgTAP 060.)
 *
 *   Tara owns "Fern": Asha, Neha and Ravi do massages and facials at Main on Mondays
 *   09:00–17:00; a facial needs a room, and there are two. Priya is a customer.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postCancel } from "@/app/api/v1/appointments/[id]/cancel/route";
import { POST as postAppointmentInvoice } from "@/app/api/v1/appointments/[id]/invoice/route";
import { POST as postReschedule } from "@/app/api/v1/appointments/[id]/reschedule/route";
import { GET as getAppointment } from "@/app/api/v1/appointments/[id]/route";
import { POST as postAppointment } from "@/app/api/v1/appointments/route";
import { POST as postCustomer } from "@/app/api/v1/customers/route";
import { POST as postResource } from "@/app/api/v1/resources/route";
import { PUT as putServiceStaff } from "@/app/api/v1/services/[id]/staff/route";
import { POST as postService } from "@/app/api/v1/services/route";
import { PUT as putSchedule } from "@/app/api/v1/staff/[id]/schedules/route";
import { POST as postStaff } from "@/app/api/v1/staff/route";
import type { Appointment } from "@/modules/appointments";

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

/** A Monday one to two weeks ahead (bookings can't be more than two years on). */
const MONDAY = (() => {
  const day = new Date(Date.now() + 8 * 86_400_000);
  while (day.getUTCDay() !== 1) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
})();
const at = (time: string) => `${MONDAY}T${time}:00+05:30`;
const instant = (time: string) => new Date(at(time)).toISOString();

const TAKEN = "Someone else changed this appointment meanwhile. Reload it and try again.";

describe.skipIf(!INTEGRATION)("appointments at the same moment", () => {
  let tara: TestUser;
  let fern: string, main: string;
  let asha: string, neha: string, ravi: string;
  let massage: string, facial: string, priya: string;
  let rooms: string[];

  const as = () => ({ token: tara.token, tenantId: fern });
  const created = async (res: Awaited<ReturnType<typeof call>>) => {
    expect(res.status).toBe(201);
    return res.json.id as string;
  };

  beforeAll(async () => {
    tara = await createUser("tara");
    const tenant = await userClient(tara.token).rpc("provision_tenant", {
      p_slug: slug("fern"),
      p_legal_name: "Fern",
      p_display_name: "Fern",
      p_business_type: "salon",
    });
    if (tenant.error) throw tenant.error;
    fern = tenant.data;
    const branch = await adminClient()
      .from("tenant_branches")
      .update({ timezone: null })
      .eq("tenant_id", fern)
      .eq("is_default", true)
      .select("id")
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;

    const staff = (displayName: string) =>
      call(postStaff, "/api/v1/staff", {
        ...as(),
        method: "POST",
        body: { displayName, branchIds: [main] },
      }).then(created);
    const service = (name: string) =>
      call(postService, "/api/v1/services", {
        ...as(),
        method: "POST",
        body: { name, durationMin: "60", price: "1500" },
      }).then(created);
    [asha, neha, ravi, massage, facial, priya] = await Promise.all([
      staff("Asha"),
      staff("Neha"),
      staff("Ravi"),
      service("Massage"),
      service("Facial"),
      call(postCustomer, "/api/v1/customers", {
        ...as(),
        method: "POST",
        body: { fullName: "Priya" },
      }).then(created),
    ]);

    for (const id of [massage, facial]) {
      const linked = await call(putServiceStaff, `/api/v1/services/${id}/staff`, {
        ...as(),
        method: "PUT",
        params: { id },
        body: { staff: [asha, neha, ravi].map((staffId) => ({ staffId })) },
      });
      expect(linked.status).toBe(204);
    }
    for (const id of [asha, neha, ravi]) {
      const hours = await call(putSchedule, `/api/v1/staff/${id}/schedules`, {
        ...as(),
        method: "PUT",
        params: { id },
        body: {
          hours: [{ weekday: "mon", branchId: main, start: "09:00", end: "17:00" }],
          breaks: [],
        },
      });
      expect(hours.status).toBe(204);
    }
    rooms = [];
    for (const name of ["Room 1", "Room 2"]) {
      rooms.push(
        await created(
          await call(postResource, "/api/v1/resources", {
            ...as(),
            method: "POST",
            body: { branchId: main, name, type: "room", serviceIds: [facial] },
          }),
        ),
      );
    }
  });

  const book = (body: Record<string, unknown>) =>
    call(postAppointment, "/api/v1/appointments", {
      ...as(),
      method: "POST",
      body: { branchId: main, customerId: priya, services: [{ serviceId: massage }], ...body },
    });
  const withStaff = (staffId: string, serviceId = massage) => ({
    services: [{ serviceId, staffId }],
  });
  const times = <T>(n: number, request: () => Promise<T>) =>
    Promise.all(Array.from({ length: n }, request));
  const statuses = (results: Awaited<ReturnType<typeof call>>[]) =>
    results.map((r) => r.status).sort();

  /** The active lines starting at a time on MONDAY, as the database holds them. */
  const linesAt = async (time: string) => {
    const res = await adminClient()
      .from("appointment_services")
      .select("staff_id, resource_id")
      .eq("tenant_id", fern)
      .eq("is_active", true)
      .eq("start_at", instant(time));
    if (res.error) throw res.error;
    return res.data;
  };
  const used = async () => {
    const res = await adminClient()
      .from("usage_counters")
      .select("used")
      .eq("tenant_id", fern)
      .eq("metric_key", "appointments_per_month")
      .order("period", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (res.error) throw res.error;
    return res.data?.used ?? 0;
  };

  it("lets one of six requests for the same person and time through", async () => {
    const results = await times(6, () => book({ startAt: at("09:00"), ...withStaff(asha) }));
    expect(statuses(results)).toEqual([201, 409, 409, 409, 409, 409]);
    for (const refused of results.filter((r) => r.status === 409)) {
      expect(refused.json.error).toMatchObject({
        code: "SLOT_UNAVAILABLE",
        message: "Service 1: Asha is not free then.",
      });
    }
    expect(await linesAt("09:00")).toEqual([{ staff_id: asha, resource_id: null }]);
  });

  it("gives requests for anyone to different people, and refuses only when nobody is left", async () => {
    const results = await times(4, () => book({ startAt: at("10:00") }));
    expect(statuses(results)).toEqual([201, 201, 201, 409]);
    const booked = results
      .filter((r) => r.status === 201)
      .map((r) => r.json as unknown as Appointment);
    expect(booked.map((a) => a.primaryStaffId).sort()).toEqual([asha, neha, ravi].sort());
    expect(results.find((r) => r.status === 409)?.json.error).toMatchObject({
      code: "SLOT_UNAVAILABLE",
      message: "Service 1: nobody is free for Massage then.",
    });
    expect(await linesAt("10:00")).toHaveLength(3);
  });

  it("gives each a room of its own, and refuses when the rooms run out", async () => {
    const results = await times(3, () =>
      book({ startAt: at("11:00"), services: [{ serviceId: facial }] }),
    );
    expect(statuses(results)).toEqual([201, 201, 409]);
    const lines = results
      .filter((r) => r.status === 201)
      .map((r) => (r.json as unknown as Appointment).lines[0]);
    expect(lines.map((l) => l.resourceId).sort()).toEqual([...rooms].sort());
    expect(lines.map((l) => l.staffId).sort()).toEqual([asha, neha].sort());
    expect(results.find((r) => r.status === 409)?.json.error).toMatchObject({
      code: "SLOT_UNAVAILABLE",
      message: "Service 1: no room or equipment for Facial is free then.",
    });
  });

  it("makes one appointment for one key, however many times it's sent at once", async () => {
    const before = await used();
    const results = await times(6, () =>
      book({ startAt: at("12:00"), ...withStaff(asha), idempotencyKey: "fern-1200" }),
    );
    expect(statuses(results)).toEqual([201, 201, 201, 201, 201, 201]);
    expect(new Set(results.map((r) => r.json.id)).size).toBe(1);
    const made = await adminClient()
      .from("appointments")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", fern)
      .eq("idempotency_key", "fern-1200");
    expect(made.count).toBe(1);
    expect(await used()).toBe(before + 1);
  });

  const move = (id: string, body: Record<string, unknown>) =>
    call(postReschedule, `/api/v1/appointments/${id}/reschedule`, {
      ...as(),
      method: "POST",
      params: { id },
      body,
    });

  it("lets one of a move and a booking into the same free time through", async () => {
    const booked = await book({ startAt: at("13:00"), ...withStaff(asha) });
    expect(booked.status).toBe(201);
    const appointment = booked.json as unknown as Appointment;

    const [moved, other] = await Promise.all([
      move(appointment.id, { startAt: at("14:00"), version: appointment.version }),
      book({ startAt: at("14:00"), ...withStaff(asha) }),
    ]);
    expect([moved.status, other.status]).toContainEqual(409);
    expect([moved.status, other.status].filter((s) => s !== 409)).toHaveLength(1);
    expect((moved.status === 409 ? moved : other).json.error).toMatchObject({
      code: "SLOT_UNAVAILABLE",
      message: "Service 1: Asha is not free then.",
    });
    expect(await linesAt("14:00")).toEqual([{ staff_id: asha, resource_id: null }]);
  });

  it("takes one of two changes made from the same version", async () => {
    const booked = await book({ startAt: at("13:00"), ...withStaff(neha) });
    expect(booked.status).toBe(201);
    const appointment = booked.json as unknown as Appointment;

    const [moved, cancelled] = await Promise.all([
      move(appointment.id, { startAt: at("15:00"), version: appointment.version }),
      call(postCancel, `/api/v1/appointments/${appointment.id}/cancel`, {
        ...as(),
        method: "POST",
        params: { id: appointment.id },
        body: { version: appointment.version, reason: "Changed plans" },
      }),
    ]);
    expect(statuses([moved, cancelled])).toEqual([200, 409]);
    expect((moved.status === 409 ? moved : cancelled).json.error).toMatchObject({
      code: "CONFLICT",
      message: TAKEN,
    });

    const read = await call(getAppointment, `/api/v1/appointments/${appointment.id}`, {
      ...as(),
      params: { id: appointment.id },
    });
    const after = read.json as unknown as Appointment;
    expect(after.version).toBe(appointment.version + 1);
    expect(after.status).toBe(cancelled.status === 200 ? "cancelled" : "booked");
    expect(new Date(after.startAt).toISOString()).toBe(
      instant(moved.status === 200 ? "15:00" : "13:00"),
    );
  });

  it("bills an appointment once when it's billed twice at once", async () => {
    // Asha's massage for Priya an hour ago, written directly (bookings can't be made in the past).
    const start = new Date(Date.now() - 3_600_000).toISOString();
    const end = new Date().toISOString();
    const appointment = await adminClient()
      .from("appointments")
      .insert({
        tenant_id: fern,
        branch_id: main,
        customer_id: priya,
        primary_staff_id: asha,
        start_at: start,
        end_at: end,
        created_by: tara.id,
      })
      .select("id")
      .single();
    if (appointment.error) throw appointment.error;
    const id = appointment.data.id;
    const line = await adminClient().from("appointment_services").insert({
      tenant_id: fern,
      appointment_id: id,
      position: 1,
      service_id: massage,
      staff_id: asha,
      start_at: start,
      end_at: end,
      blocked_start: start,
      blocked_end: end,
      price: 1500,
    });
    if (line.error) throw line.error;

    const bill = () =>
      call(postAppointmentInvoice, `/api/v1/appointments/${id}/invoice`, {
        ...as(),
        method: "POST",
        params: { id },
        body: { version: 1 },
      });
    const [one, two] = await Promise.all([bill(), bill()]);
    expect(statuses([one, two])).toEqual([200, 201]);
    expect(one.json.invoice).toEqual(two.json.invoice);
    const invoices = await adminClient()
      .from("invoices")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", fern)
      .eq("source_type", "appointment")
      .eq("source_id", id);
    expect(invoices.count).toBe(1);
  });

  // Last: it leaves Fern at its limit.
  it("gives the plan's last place this month to one booking", async () => {
    const before = await used();
    const limited = await adminClient()
      .from("tenant_entitlements")
      .update({ limits: { appointments_per_month: { soft: before + 1, hard: before + 1 } } })
      .eq("tenant_id", fern);
    if (limited.error) throw limited.error;

    const results = await Promise.all(
      [asha, neha, ravi].map((staffId) => book({ startAt: at("16:00"), ...withStaff(staffId) })),
    );
    expect(statuses(results)).toEqual([201, 402, 402]);
    for (const refused of results.filter((r) => r.status === 402)) {
      expect(refused.json.error).toMatchObject({
        code: "QUOTA_EXCEEDED",
        message: `Your plan allows ${before + 1} appointments per month. Upgrade to add more.`,
      });
    }
    expect(await used()).toBe(before + 1);
    expect(await linesAt("16:00")).toHaveLength(1);
  });
});
