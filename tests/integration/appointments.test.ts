/**
 * Tasks 7.6–7.10 and 7.12: booking, moving, status changes, billing, reminder emails and the
 * plan's appointments per month through the real API and PostgREST, including two requests for
 * the same time at once. (The rules, buffers, rooms, roles and the exclusion constraints
 * themselves are covered by pgTAP 054–059.)
 *
 *   Tara owns "Fern": Asha does massages at Main on Mondays 09:00–12:00;
 *   Priya is a customer. Uma owns another business.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postCancel } from "@/app/api/v1/appointments/[id]/cancel/route";
import { POST as postCheckIn } from "@/app/api/v1/appointments/[id]/check-in/route";
import { POST as postComplete } from "@/app/api/v1/appointments/[id]/complete/route";
import { POST as postConfirm } from "@/app/api/v1/appointments/[id]/confirm/route";
import { GET as getHistory } from "@/app/api/v1/appointments/[id]/history/route";
import {
  GET as getAppointmentInvoice,
  POST as postAppointmentInvoice,
} from "@/app/api/v1/appointments/[id]/invoice/route";
import { GET as getReminders } from "@/app/api/v1/appointments/[id]/reminders/route";
import { POST as postReschedule } from "@/app/api/v1/appointments/[id]/reschedule/route";
import { GET as getAppointment } from "@/app/api/v1/appointments/[id]/route";
import { GET as listAppointments, POST as postAppointment } from "@/app/api/v1/appointments/route";
import { GET as getAvailability } from "@/app/api/v1/availability/route";
import { POST as postCustomer } from "@/app/api/v1/customers/route";
import { GET as getInvoice } from "@/app/api/v1/invoices/[id]/route";
import { PUT as putServiceStaff } from "@/app/api/v1/services/[id]/staff/route";
import { POST as postService } from "@/app/api/v1/services/route";
import { PUT as putSchedule } from "@/app/api/v1/staff/[id]/schedules/route";
import { POST as postStaff } from "@/app/api/v1/staff/route";
import {
  slotTime,
  type Appointment,
  type AppointmentInvoice,
  type AppointmentReminder,
  type AppointmentStatusChange,
  type Slot,
} from "@/modules/appointments";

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

describe.skipIf(!INTEGRATION)("appointments", () => {
  let tara: TestUser, uma: TestUser;
  let fern: string, umas: string;
  let main: string;
  let asha: string, massage: string, priya: string;

  const provision = async (user: TestUser, name: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(name.toLowerCase()),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", created.data)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    return { tenantId: created.data, branchId: branch.data.id };
  };
  const as = (user: TestUser = tara, tenantId = fern) => ({ token: user.token, tenantId });
  const created = async (res: Awaited<ReturnType<typeof call>>) => {
    expect(res.status).toBe(201);
    return res.json.id as string;
  };

  beforeAll(async () => {
    [tara, uma] = await Promise.all([createUser("tara"), createUser("uma")]);
    const [f, u] = await Promise.all([provision(tara, "Fern"), provision(uma, "Umas")]);
    fern = f.tenantId;
    umas = u.tenantId;
    main = f.branchId;
    const zone = await adminClient()
      .from("tenant_branches")
      .update({ timezone: null })
      .eq("id", main);
    if (zone.error) throw zone.error;

    [asha, massage, priya] = await Promise.all([
      created(
        await call(postStaff, "/api/v1/staff", {
          ...as(),
          method: "POST",
          body: { displayName: "Asha", branchIds: [main] },
        }),
      ),
      created(
        await call(postService, "/api/v1/services", {
          ...as(),
          method: "POST",
          body: { name: "Massage", durationMin: "60", price: "1500" },
        }),
      ),
      created(
        await call(postCustomer, "/api/v1/customers", {
          ...as(),
          method: "POST",
          body: { fullName: "Priya" },
        }),
      ),
    ]);
    const linked = await call(putServiceStaff, `/api/v1/services/${massage}/staff`, {
      ...as(),
      method: "PUT",
      params: { id: massage },
      body: { staff: [{ staffId: asha }] },
    });
    expect(linked.status).toBe(204);
    const hours = await call(putSchedule, `/api/v1/staff/${asha}/schedules`, {
      ...as(),
      method: "PUT",
      params: { id: asha },
      body: {
        hours: [{ weekday: "mon", branchId: main, start: "09:00", end: "12:00" }],
        breaks: [],
      },
    });
    expect(hours.status).toBe(204);
  });

  const book = (body: Record<string, unknown>, user?: TestUser, tenantId?: string) =>
    call(postAppointment, "/api/v1/appointments", {
      ...as(user, tenantId),
      method: "POST",
      body: { branchId: main, customerId: priya, services: [{ serviceId: massage }], ...body },
    });

  let first: Appointment;

  it("books a time, and a retry with the same key returns the same appointment", async () => {
    const res = await book({ startAt: at("09:00"), idempotencyKey: "fern-0900" });
    expect(res.status).toBe(201);
    first = res.json as unknown as Appointment;
    expect(first).toMatchObject({
      branchId: main,
      customerId: priya,
      primaryStaffId: asha,
      status: "booked",
      source: "staff",
      bookingPolicyId: null,
    });
    expect(new Date(first.startAt).toISOString()).toBe(instant("09:00"));
    expect(new Date(first.endAt).toISOString()).toBe(instant("10:00"));
    expect(first.lines).toHaveLength(1);
    expect(first.lines[0]).toMatchObject({
      position: 1,
      staffId: asha,
      price: 1500,
      isActive: true,
    });

    const again = await book({ startAt: at("09:00"), idempotencyKey: "fern-0900" });
    expect(again.status).toBe(201);
    expect(again.json.id).toBe(first.id);
  });

  it("refuses a time that is taken: 409 SLOT_UNAVAILABLE", async () => {
    const asked = await book({
      startAt: at("09:30"),
      services: [{ serviceId: massage, staffId: asha }],
    });
    expect(asked.status).toBe(409);
    expect(asked.json.error).toMatchObject({
      code: "SLOT_UNAVAILABLE",
      message: "Service 1: Asha is not free then.",
    });
    const anyone = await book({ startAt: at("09:30") });
    expect(anyone.status).toBe(409);
    expect(anyone.json.error).toMatchObject({
      code: "SLOT_UNAVAILABLE",
      message: "Service 1: nobody is free for Massage then.",
    });
  });

  it("lets exactly one of two requests for the same time through", async () => {
    const results = await Promise.all([
      book({ startAt: at("10:00"), idempotencyKey: "fern-1000-a" }),
      book({ startAt: at("10:00"), idempotencyKey: "fern-1000-b" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)?.json.error).toMatchObject({
      code: "SLOT_UNAVAILABLE",
    });
  });

  it("takes booked time out of the free times", async () => {
    const res = await call(
      getAvailability,
      `/api/v1/availability?${new URLSearchParams({ branchId: main, serviceId: massage, date: MONDAY })}`,
      as(),
    );
    expect(res.status).toBe(200);
    expect((res.json.data as Slot[]).map((s) => slotTime(s.localStart))).toEqual(["11:00"]);
  });

  it("lists and reads appointments", async () => {
    const list = await call(
      listAppointments,
      `/api/v1/appointments?${new URLSearchParams({ from: at("00:00"), to: `${MONDAY}T23:59:00+05:30`, branchId: main })}`,
      as(),
    );
    expect(list.status).toBe(200);
    const data = list.json.data as Appointment[];
    expect(data.map((a) => new Date(a.startAt).toISOString())).toEqual([
      instant("09:00"),
      instant("10:00"),
    ]);
    const one = await call(getAppointment, `/api/v1/appointments/${first.id}`, {
      ...as(),
      params: { id: first.id },
    });
    expect(one.status).toBe(200);
    expect(one.json.id).toBe(first.id);
    const missing = crypto.randomUUID();
    const none = await call(getAppointment, `/api/v1/appointments/${missing}`, {
      ...as(),
      params: { id: missing },
    });
    expect(none.status).toBe(404);
  });

  it("checks the request", async () => {
    const noOffset = await book({ startAt: `${MONDAY}T11:00:00` });
    expect(noOffset.status).toBe(422);
    const noServices = await book({ startAt: at("11:00"), services: [] });
    expect(noServices.status).toBe(422);
    const past = await book({ startAt: "2020-01-06T11:00:00+05:30" });
    expect(past.status).toBe(422);
    expect(past.json.error).toMatchObject({
      code: "VALIDATION_FAILED",
      message: "That time has passed.",
    });
  });

  it("is for the business's own people", async () => {
    expect((await book({ startAt: at("11:00") }, uma)).status).toBe(403);
    expect((await book({ startAt: at("11:00") }, uma, umas)).status).toBe(403);
    const read = await call(getAppointment, `/api/v1/appointments/${first.id}`, {
      ...as(uma, umas),
      params: { id: first.id },
    });
    expect(read.status).toBe(404);
  });

  // Task 7.7: the calendar's drag and "Move". Asha is booked 09:00 and 10:00.
  const move = (id: string, body: Record<string, unknown>, user?: TestUser, tenantId?: string) =>
    call(postReschedule, `/api/v1/appointments/${id}/reschedule`, {
      ...as(user, tenantId),
      method: "POST",
      params: { id },
      body,
    });

  it("moves an appointment, re-checked, and refuses a stale version", async () => {
    const moved = await move(first.id, { startAt: at("11:00"), version: first.version });
    expect(moved.status).toBe(200);
    const after = moved.json as unknown as Appointment;
    expect(new Date(after.startAt).toISOString()).toBe(instant("11:00"));
    expect(new Date(after.lines[0].startAt).toISOString()).toBe(instant("11:00"));
    expect(after).toMatchObject({
      version: first.version + 1,
      rescheduleCount: 1,
      customer: { name: "Priya", phone: null },
    });

    const stale = await move(first.id, { startAt: at("09:00"), version: first.version });
    expect(stale.status).toBe(409);
    expect(stale.json.error).toMatchObject({
      code: "CONFLICT",
      message: "Someone else changed this appointment meanwhile. Reload it and try again.",
    });

    const taken = await move(first.id, { startAt: at("10:30"), version: after.version });
    expect(taken.status).toBe(409);
    expect(taken.json.error).toMatchObject({
      code: "SLOT_UNAVAILABLE",
      message: "Service 1: Asha is not free then.",
    });
  });

  it("checks the move", async () => {
    expect((await move(first.id, { startAt: at("09:00") })).status).toBe(422);
    const halfChange = await move(first.id, {
      startAt: at("09:00"),
      version: 2,
      lineId: first.lines[0].id,
    });
    expect(halfChange.status).toBe(422);
    const past = await move(first.id, { startAt: "2020-01-06T11:00:00+05:30", version: 2 });
    expect(past.status).toBe(422);
    expect(past.json.error).toMatchObject({ message: "That time has passed." });
    const missing = crypto.randomUUID();
    expect((await move(missing, { startAt: at("09:00"), version: 1 })).status).toBe(404);
  });

  // Task 7.8: status changes and their history.
  const STATUS_ROUTES = {
    confirm: postConfirm,
    "check-in": postCheckIn,
    complete: postComplete,
    cancel: postCancel,
  } as const;
  const change = (
    id: string,
    action: keyof typeof STATUS_ROUTES,
    body: Record<string, unknown>,
    user?: TestUser,
    tenantId?: string,
  ) =>
    call(STATUS_ROUTES[action], `/api/v1/appointments/${id}/${action}`, {
      ...as(user, tenantId),
      method: "POST",
      params: { id },
      body,
    });

  it("confirms, cancels with a reason, and keeps the history", async () => {
    const booked = await book({ startAt: at("09:00") });
    expect(booked.status).toBe(201);
    const appointment = booked.json as unknown as Appointment;

    const confirmed = await change(appointment.id, "confirm", { version: appointment.version });
    expect(confirmed.status).toBe(200);
    expect(confirmed.json).toMatchObject({ status: "confirmed", version: appointment.version + 1 });

    const early = await change(appointment.id, "check-in", { version: appointment.version + 1 });
    expect(early.status).toBe(409);
    expect(early.json.error).toMatchObject({
      code: "CONFLICT",
      message: "That can be done from the day of the appointment.",
    });

    const cancelled = await change(appointment.id, "cancel", {
      version: appointment.version + 1,
      reason: "Unwell",
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.json).toMatchObject({ status: "cancelled", cancelledReason: "Unwell" });

    const final = await change(appointment.id, "complete", { version: appointment.version + 2 });
    expect(final.status).toBe(409);
    expect(final.json.error).toMatchObject({
      code: "CONFLICT",
      message: "This appointment is cancelled, so it can't be completed.",
    });

    const history = await call(getHistory, `/api/v1/appointments/${appointment.id}/history`, {
      ...as(),
      params: { id: appointment.id },
    });
    expect(history.status).toBe(200);
    const entries = history.json.data as AppointmentStatusChange[];
    expect(entries.map((h) => [h.fromStatus, h.toStatus])).toEqual([
      [null, "booked"],
      ["booked", "confirmed"],
      ["confirmed", "cancelled"],
    ]);
    expect(entries[2]).toMatchObject({ reason: "Unwell", late: false });

    // Its time is free again.
    expect((await book({ startAt: at("09:00") })).status).toBe(201);
  });

  it("checks status changes", async () => {
    expect((await change(first.id, "confirm", {})).status).toBe(422);
    expect((await change(first.id, "confirm", { version: 2, status: "completed" })).status).toBe(
      422,
    );
    const missing = crypto.randomUUID();
    expect((await change(missing, "confirm", { version: 1 })).status).toBe(404);
    expect((await change(first.id, "confirm", { version: 2 }, uma)).status).toBe(403);
    expect((await change(first.id, "confirm", { version: 2 }, uma, umas)).status).toBe(404);
    const theirs = await call(getHistory, `/api/v1/appointments/${first.id}/history`, {
      ...as(uma, umas),
      params: { id: first.id },
    });
    expect(theirs.status).toBe(404);
  });

  it("is moved only by the business's own people", async () => {
    expect((await move(first.id, { startAt: at("09:00"), version: 2 }, uma)).status).toBe(403);
    expect((await move(first.id, { startAt: at("09:00"), version: 2 }, uma, umas)).status).toBe(
      404,
    );
  });

  // Task 7.9: billing in one step.
  const bill = (id: string, body: Record<string, unknown>, user?: TestUser, tenantId?: string) =>
    call(postAppointmentInvoice, `/api/v1/appointments/${id}/invoice`, {
      ...as(user, tenantId),
      method: "POST",
      params: { id },
      body,
    });
  const invoiceOf = (id: string, user?: TestUser, tenantId?: string) =>
    call(getAppointmentInvoice, `/api/v1/appointments/${id}/invoice`, {
      ...as(user, tenantId),
      params: { id },
    });

  /** Asha's massage for Priya an hour ago, written directly (bookings can't be made in the past). */
  const anHourAgo = async () => {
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
    const line = await adminClient().from("appointment_services").insert({
      tenant_id: fern,
      appointment_id: appointment.data.id,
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
    return appointment.data.id;
  };

  it("bills an appointment of today in one step, once, and completes it", async () => {
    const id = await anHourAgo();
    const before = await invoiceOf(id);
    expect(before.status).toBe(200);
    expect(before.json).toEqual({ data: null });

    const billed = await bill(id, { version: 1 });
    expect(billed.status).toBe(201);
    const invoice = billed.json.invoice as AppointmentInvoice;
    expect(invoice).toMatchObject({ status: "unpaid" });
    expect(invoice.invoiceNumber).toBeTruthy();
    expect(billed.json.appointment).toMatchObject({ id, status: "completed", version: 2 });

    const full = await call(getInvoice, `/api/v1/invoices/${invoice.id}`, {
      ...as(),
      params: { id: invoice.id },
    });
    expect(full.status).toBe(200);
    expect(full.json).toMatchObject({
      invoiceNumber: invoice.invoiceNumber,
      grandTotal: invoice.grandTotal,
      branchId: main,
      customerId: priya,
      lines: [{ itemType: "service", itemId: massage, qty: 1, unitPrice: 1500, staffId: asha }],
    });

    // A second click, from the version it had: that invoice, not another.
    const again = await bill(id, { version: 1 });
    expect(again.status).toBe(200);
    expect(again.json.invoice).toEqual(invoice);
    expect((await invoiceOf(id)).json).toEqual({ data: invoice });

    const history = await call(getHistory, `/api/v1/appointments/${id}/history`, {
      ...as(),
      params: { id },
    });
    expect(
      (history.json.data as AppointmentStatusChange[]).map((h) => [h.fromStatus, h.toStatus]),
    ).toEqual([
      [null, "booked"],
      ["booked", "completed"],
    ]);
  });

  it("refuses to bill before the appointment's day, and checks the request", async () => {
    // first: booked for MONDAY, at version 2 since it was moved.
    const early = await bill(first.id, { version: 2 });
    expect(early.status).toBe(409);
    expect(early.json.error).toMatchObject({
      code: "CONFLICT",
      message: "It can be billed from the day of the appointment.",
    });
    expect((await invoiceOf(first.id)).json).toEqual({ data: null });

    expect((await bill(first.id, {})).status).toBe(422);
    expect((await bill(first.id, { version: 2, lines: [] })).status).toBe(422);
    const missing = crypto.randomUUID();
    expect((await bill(missing, { version: 1 })).status).toBe(404);
    expect((await bill(first.id, { version: 2 }, uma)).status).toBe(403);
    expect((await bill(first.id, { version: 2 }, uma, umas)).status).toBe(404);
    expect((await invoiceOf(first.id, uma, umas)).status).toBe(404);
  });

  // Task 7.10: reminder emails. MONDAY is full by now; the Monday after is free.
  const remindersOf = (id: string, user?: TestUser, tenantId?: string) =>
    call(getReminders, `/api/v1/appointments/${id}/reminders`, {
      ...as(user, tenantId),
      params: { id },
    });
  const NEXT_MONDAY = new Date(Date.parse(`${MONDAY}T00:00:00Z`) + 7 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const next = (time: string) => `${NEXT_MONDAY}T${time}:00+05:30`;
  const dayBefore = (time: string) => new Date(Date.parse(next(time)) - 86_400_000).toISOString();

  it("emails a reminder a day before, moved and cancelled with the appointment", async () => {
    const meena = await created(
      await call(postCustomer, "/api/v1/customers", {
        ...as(),
        method: "POST",
        body: { fullName: "Meena", email: "meena@example.com" },
      }),
    );
    const booked = await book({ startAt: next("09:00"), customerId: meena });
    expect(booked.status).toBe(201);
    const appointment = booked.json as unknown as Appointment;

    const scheduled = await remindersOf(appointment.id);
    expect(scheduled.status).toBe(200);
    const [reminder, ...others] = scheduled.json.data as AppointmentReminder[];
    expect(others).toEqual([]);
    expect(reminder).toMatchObject({
      channel: "email",
      hoursBefore: 24,
      status: "scheduled",
      sentAt: null,
    });
    expect(new Date(reminder.sendAt).toISOString()).toBe(dayBefore("09:00"));

    // The email the dispatcher will send then (read as the service role).
    const link = await adminClient()
      .from("appointment_reminders")
      .select("notification_id")
      .eq("id", reminder.id)
      .single();
    if (link.error) throw link.error;
    const email = await adminClient()
      .from("notifications")
      .select("event_key, channel, recipient_email, status, payload")
      .eq("id", link.data.notification_id ?? "")
      .single();
    if (email.error) throw email.error;
    expect(email.data).toMatchObject({
      event_key: "appointment.reminder",
      channel: "email",
      recipient_email: "meena@example.com",
      status: "queued",
      payload: { customer_name: "Meena", services: "Massage", time: "9:00 AM" },
    });

    const moved = await move(appointment.id, {
      startAt: next("10:00"),
      version: appointment.version,
    });
    expect(moved.status).toBe(200);
    const afterMove = (await remindersOf(appointment.id)).json.data as AppointmentReminder[];
    expect(afterMove.map((r) => [r.status, new Date(r.sendAt).toISOString()])).toEqual([
      ["scheduled", dayBefore("10:00")],
      ["cancelled", dayBefore("09:00")],
    ]);

    const cancelled = await change(appointment.id, "cancel", {
      version: appointment.version + 1,
      reason: "Travelling",
    });
    expect(cancelled.status).toBe(200);
    const afterCancel = (await remindersOf(appointment.id)).json.data as AppointmentReminder[];
    expect(afterCancel.map((r) => r.status)).toEqual(["cancelled", "cancelled"]);

    expect((await remindersOf(appointment.id, uma)).status).toBe(403);
    expect((await remindersOf(appointment.id, uma, umas)).status).toBe(404);
  });

  it("schedules none for a customer without an email address", async () => {
    // first (Priya, no email address) is booked for MONDAY.
    const res = await remindersOf(first.id);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ data: [] });
  });

  // Task 7.12: appointments per month. Last: it leaves Fern at its limit.
  it("counts each booking toward the month, warns near the plan's limit and holds it", async () => {
    const used = async () => {
      const res = await adminClient()
        .from("usage_counters")
        .select("used")
        .eq("tenant_id", fern)
        .eq("metric_key", "appointments_per_month")
        .order("period", { ascending: false })
        .limit(1)
        .single();
      if (res.error) throw res.error;
      return res.data.used;
    };
    const before = await used();
    expect(before).toBeGreaterThan(0);

    // A plan that allows one more this month (as recompute_entitlements leaves it).
    const limited = await adminClient()
      .from("tenant_entitlements")
      .update({ limits: { appointments_per_month: { soft: before + 1, hard: before + 1 } } })
      .eq("tenant_id", fern);
    if (limited.error) throw limited.error;

    const last = await book({ startAt: next("11:00") });
    expect(last.status).toBe(201);
    expect(last.json.warnings).toEqual([
      { metric: "appointments_per_month", used: before + 1, soft: before + 1 },
    ]);
    expect(await used()).toBe(before + 1);

    const over = await book({ startAt: next("09:00") });
    expect(over.status).toBe(402);
    expect(over.json.error).toMatchObject({
      code: "QUOTA_EXCEEDED",
      message: `Your plan allows ${before + 1} appointments per month. Upgrade to add more.`,
    });
    expect(await used()).toBe(before + 1);
  });
});
