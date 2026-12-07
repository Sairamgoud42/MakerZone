import { describe, expect, it } from "vitest";

import {
  APPOINTMENT_STATUSES,
  STATUS_ACTIONS,
  STATUS_CHANGES,
  appointmentMinutes,
  appointmentStatusChangeSchema,
  appointmentTotal,
  createAppointmentSchema,
  invoiceAppointmentSchema,
  listAppointmentsQuerySchema,
  rescheduleAppointmentSchema,
  type AppointmentLine,
} from "./appointments";

const MAIN = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const PRIYA = "6fa459ea-ee8a-4ca4-894e-db77e160355e";
const CUT = "9b2c3a6e-6c1f-4f4b-9d7e-2b8f1a0c5d11";
const ASHA = "3f1d7b52-8a4e-4c2a-b6f0-7e9d2c4a1b22";

const messages = (result: { error?: { issues: { message: string; path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((i) => `${i.path.join(".")}: ${i.message}`) ?? [];

describe("createAppointmentSchema", () => {
  const base = {
    branchId: MAIN,
    customerId: PRIYA,
    startAt: "2027-01-04T10:00:00+05:30",
    services: [{ serviceId: CUT }],
  };

  it("parses a booking, with anyone unless a staff member is chosen", () => {
    expect(createAppointmentSchema.parse(base)).toEqual(base);
    expect(
      createAppointmentSchema.parse({
        ...base,
        startAt: "2027-01-04T04:30:00Z",
        services: [
          { serviceId: CUT, staffId: ASHA },
          { serviceId: CUT, staffId: "" },
        ],
        notes: "  Prefers the window seat ",
        idempotencyKey: "a1b2c3",
      }),
    ).toEqual({
      ...base,
      startAt: "2027-01-04T04:30:00Z",
      services: [{ serviceId: CUT, staffId: ASHA }, { serviceId: CUT }],
      notes: "Prefers the window seat",
      idempotencyKey: "a1b2c3",
    });
    expect(createAppointmentSchema.parse({ ...base, notes: "  " }).notes).toBeUndefined();
  });

  it("needs an instant with its offset, so the time is never guessed", () => {
    expect(
      messages(createAppointmentSchema.safeParse({ ...base, startAt: "2027-01-04T10:00:00" })),
    ).toEqual(["startAt: Give the start as a date and time with its offset."]);
    expect(createAppointmentSchema.safeParse({ ...base, startAt: "2027-01-04" }).success).toBe(
      false,
    );
  });

  it("needs one to ten services", () => {
    expect(messages(createAppointmentSchema.safeParse({ ...base, services: [] }))).toEqual([
      "services: Add a service.",
    ]);
    expect(
      messages(
        createAppointmentSchema.safeParse({
          ...base,
          services: Array.from({ length: 11 }, () => ({ serviceId: CUT })),
        }),
      ),
    ).toEqual(["services: At most 10 services in one appointment."]);
  });

  it("names what is missing and refuses unknown fields", () => {
    expect(messages(createAppointmentSchema.safeParse({ ...base, customerId: undefined }))).toEqual(
      ["customerId: Choose a customer."],
    );
    expect(
      messages(
        createAppointmentSchema.safeParse({
          ...base,
          services: [{ serviceId: CUT, staffId: "x" }],
        }),
      ),
    ).toEqual(["services.0.staffId: Choose a staff member."]);
    expect(createAppointmentSchema.safeParse({ ...base, status: "confirmed" }).success).toBe(false);
    expect(
      createAppointmentSchema.safeParse({ ...base, services: [{ serviceId: CUT, price: 10 }] })
        .success,
    ).toBe(false);
    expect(createAppointmentSchema.safeParse({ ...base, notes: "x".repeat(1001) }).success).toBe(
      false,
    );
  });
});

describe("listAppointmentsQuerySchema", () => {
  const range = { from: "2027-01-04T00:00:00+05:30", to: "2027-01-11T00:00:00+05:30" };

  it("parses a range and its filters", () => {
    expect(listAppointmentsQuerySchema.parse({ ...range, branchId: MAIN, staffId: "" })).toEqual({
      ...range,
      branchId: MAIN,
    });
    expect(listAppointmentsQuerySchema.parse({ ...range, status: "booked" }).status).toBe("booked");
  });

  it("needs the end after the start, at most 62 days on", () => {
    expect(
      messages(listAppointmentsQuerySchema.safeParse({ from: range.to, to: range.from })),
    ).toEqual(["to: End after the start."]);
    expect(
      messages(
        listAppointmentsQuerySchema.safeParse({
          from: "2027-01-01T00:00:00Z",
          to: "2027-03-05T00:00:00Z",
        }),
      ),
    ).toEqual(["to: At most 62 days at a time."]);
    expect(listAppointmentsQuerySchema.safeParse({ ...range, status: "late" }).success).toBe(false);
  });
});

const line = (price: number): AppointmentLine => ({
  id: "l",
  position: 1,
  serviceId: CUT,
  staffId: ASHA,
  resourceId: null,
  startAt: "2027-01-04T04:30:00Z",
  endAt: "2027-01-04T05:00:00Z",
  bufferBeforeMin: 0,
  bufferAfterMin: 0,
  blockedStart: "2027-01-04T04:30:00Z",
  blockedEnd: "2027-01-04T05:00:00Z",
  price,
  isActive: true,
});

describe("appointmentTotal and appointmentMinutes", () => {
  it("adds the services' prices to the paisa", () => {
    expect(appointmentTotal({ lines: [line(400.1), line(0.2)] })).toBe(400.3);
    expect(appointmentTotal({ lines: [] })).toBe(0);
  });

  it("is the length from the first start to the last end", () => {
    expect(
      appointmentMinutes({ startAt: "2027-01-04T10:00:00+05:30", endAt: "2027-01-04T05:45:00Z" }),
    ).toBe(75);
  });
});

describe("rescheduleAppointmentSchema", () => {
  const LINE = "c56a4180-65aa-42ec-a945-5fd21dec0538";

  it("takes the new start and the version read, and maybe who now does a service", () => {
    expect(
      rescheduleAppointmentSchema.parse({ startAt: "2027-01-04T05:30:00.000Z", version: 2 }),
    ).toEqual({ startAt: "2027-01-04T05:30:00.000Z", version: 2 });
    expect(
      rescheduleAppointmentSchema.safeParse({
        startAt: "2027-01-04T11:00:00+05:30",
        version: 2,
        lineId: LINE,
        staffId: ASHA,
      }).success,
    ).toBe(true);
  });

  it("refuses a start without its offset, a missing version, half a staff change or more", () => {
    expect(
      messages(rescheduleAppointmentSchema.safeParse({ startAt: "2027-01-04T11:00:00" })),
    ).toEqual([
      "startAt: Give the start as a date and time with its offset.",
      "version: Send the version you read.",
    ]);
    expect(
      messages(
        rescheduleAppointmentSchema.safeParse({
          startAt: "2027-01-04T11:00:00+05:30",
          version: 2,
          lineId: LINE,
        }),
      ),
    ).toEqual([
      "staffId: To change who does a service, send both the service and the staff member.",
    ]);
    expect(
      rescheduleAppointmentSchema.safeParse({
        startAt: "2027-01-04T11:00:00+05:30",
        version: 0,
      }).success,
    ).toBe(false);
    expect(
      rescheduleAppointmentSchema.safeParse({
        startAt: "2027-01-04T11:00:00+05:30",
        version: 2,
        notes: "x",
      }).success,
    ).toBe(false);
  });
});

describe("status changes", () => {
  it("go forward, end in cancelled or a no-show, and stop at completed and cancelled", () => {
    expect(STATUS_CHANGES.completed).toEqual([]);
    expect(STATUS_CHANGES.cancelled).toEqual([]);
    expect(STATUS_CHANGES.in_progress).toEqual(["completed"]);
    expect(STATUS_CHANGES.no_show).toEqual(["checked_in"]);
    expect(STATUS_CHANGES.in_progress).not.toContain("cancelled");
    expect(STATUS_CHANGES.checked_in).not.toContain("no_show");
    // Never back to booked, never to itself.
    for (const status of APPOINTMENT_STATUSES) {
      expect(STATUS_CHANGES[status]).not.toContain("booked");
      expect(STATUS_CHANGES[status]).not.toContain(status);
    }
  });

  it("each have an endpoint", () => {
    const targets = new Set(APPOINTMENT_STATUSES.flatMap((s) => STATUS_CHANGES[s]));
    expect([...targets].sort()).toEqual(Object.keys(STATUS_ACTIONS).sort());
    expect(Object.values(STATUS_ACTIONS)).toEqual([
      "confirm",
      "check-in",
      "start",
      "complete",
      "cancel",
      "no-show",
    ]);
  });

  it("send the version read and maybe why", () => {
    expect(appointmentStatusChangeSchema.parse({ version: 3, reason: "  Unwell " })).toEqual({
      version: 3,
      reason: "Unwell",
    });
    expect(appointmentStatusChangeSchema.parse({ version: 3, reason: " " })).toEqual({
      version: 3,
    });
    expect(messages(appointmentStatusChangeSchema.safeParse({ reason: "x".repeat(501) }))).toEqual([
      "version: Send the version you read.",
      "reason: Keep the reason to 500 characters.",
    ]);
    expect(
      appointmentStatusChangeSchema.safeParse({ version: 3, status: "completed" }).success,
    ).toBe(false);
  });
});

describe("invoiceAppointmentSchema", () => {
  it("needs the version read; a bill discount, approval code and notes are optional", () => {
    expect(invoiceAppointmentSchema.parse({ version: 4 })).toEqual({ version: 4 });
    expect(
      invoiceAppointmentSchema.parse({
        version: 4,
        discount: { percent: "10" },
        discountApprovalCode: " 482913 ",
        notes: "  Regular  ",
      }),
    ).toEqual({
      version: 4,
      discount: { percent: 10 },
      discountApprovalCode: "482913",
      notes: "Regular",
    });
    expect(
      invoiceAppointmentSchema.parse({ version: 4, notes: " ", discountApprovalCode: "" }),
    ).toEqual({ version: 4 });
    expect(messages(invoiceAppointmentSchema.safeParse({ notes: "x".repeat(1001) }))).toEqual([
      "version: Send the version you read.",
      "notes: Keep notes to 1000 characters.",
    ]);
    expect(
      invoiceAppointmentSchema.safeParse({ version: 4, discount: { amount: 50, percent: 5 } })
        .success,
    ).toBe(false);
    // The lines come from the appointment, not the request.
    expect(invoiceAppointmentSchema.safeParse({ version: 4, lines: [] }).success).toBe(false);
  });
});
