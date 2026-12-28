/**
 * The calendar in a browser-like DOM: the API is mocked; everything else is
 * the real screen. jsdom lays nothing out (every box is at 0,0), so a pointer
 * at clientY is (clientY / 1.2) minutes below the first hour shown.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "@/lib/query";
import {
  previewMove,
  type Appointment,
  type AppointmentInvoice,
  type AppointmentReminder,
  type AppointmentStatus,
  type AppointmentStatusChange,
} from "@/modules/appointments";

import { Calendar, type CalendarProps } from "./calendar";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const MAIN = "0f8fad5b-d9cb-469f-a165-70867728950e";
const ASHA = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const RAVI = "6fa459ea-ee8a-4ca4-894e-db77e160355e";
const HAIRCUT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const HEADERS = { "x-tenant-id": "t-1" };

const props: CalendarProps = {
  tenantId: "t-1",
  currency: "INR",
  branches: [
    {
      id: MAIN,
      name: "Main",
      timeZone: "Asia/Kolkata",
      step: 15,
      hours: [
        { staffId: ASHA, weekday: 1, start: "09:00", end: "18:00" },
        { staffId: RAVI, weekday: 1, start: "09:00", end: "18:00" },
      ],
    },
  ],
  initialBranchId: MAIN,
  initialDate: "2027-01-04", // a Monday
  initialView: "day",
  staff: [
    { id: ASHA, name: "Asha", colour: "#7c3aed", branchIds: [MAIN], bookable: true },
    { id: RAVI, name: "Ravi", colour: null, branchIds: [MAIN], bookable: true },
  ],
  services: [{ id: HAIRCUT, name: "Haircut", durationMin: 30, price: 500, branches: [] }],
  can: {
    create: true,
    update: true,
    searchCustomers: true,
    addCustomers: true,
    bill: true,
    viewInvoices: true,
  },
};

// Priya's haircut with Asha, 10:00–10:30 in Kolkata.
const appointment: Appointment = {
  id: "a-1",
  branchId: MAIN,
  customerId: "c-1",
  customer: { name: "Priya", phone: "+919800000001" },
  primaryStaffId: ASHA,
  startAt: "2027-01-04T04:30:00+00:00",
  endAt: "2027-01-04T05:00:00+00:00",
  status: "booked",
  source: "staff",
  notes: null,
  bookingPolicyId: null,
  rescheduleCount: 0,
  cancelledReason: null,
  version: 2,
  createdAt: "2026-12-01T00:00:00+00:00",
  deposit: null,
  lines: [
    {
      id: "l-1",
      position: 1,
      serviceId: HAIRCUT,
      staffId: ASHA,
      resourceId: null,
      startAt: "2027-01-04T04:30:00+00:00",
      endAt: "2027-01-04T05:00:00+00:00",
      bufferBeforeMin: 0,
      bufferAfterMin: 0,
      blockedStart: "2027-01-04T04:30:00+00:00",
      blockedEnd: "2027-01-04T05:00:00+00:00",
      price: 500,
      isActive: true,
    },
  ],
};

let reschedule: (json: { startAt: string; lineId?: string; staffId?: string }) => unknown;

beforeAll(() => {
  // jsdom has no DragEvent; a MouseEvent keeps clientY.
  if (!("DragEvent" in window)) {
    Object.defineProperty(window, "DragEvent", {
      value: class DragEvent extends MouseEvent {},
      configurable: true,
    });
  }
});

// The API's state: the appointment as stored, and its history.
let current: Appointment;
let history: AppointmentStatusChange[];
let statusChange: (
  status: AppointmentStatus,
  json: { version: number; reason?: string },
) => unknown;
// Its invoice, and billing it.
let billed: AppointmentInvoice | null;
let billing: (json: { version: number }) => unknown;
// Its reminders (the database cancels them when it changes).
let reminders: AppointmentReminder[];

const STATUS_OF: Record<string, AppointmentStatus> = {
  confirm: "confirmed",
  "check-in": "checked_in",
  start: "in_progress",
  complete: "completed",
  cancel: "cancelled",
  "no-show": "no_show",
};

beforeEach(() => {
  current = appointment;
  history = [
    {
      fromStatus: null,
      toStatus: "booked",
      changedBy: "Asha",
      reason: null,
      late: false,
      changedAt: "2026-12-01T03:30:00Z",
    },
  ];
  reschedule = (json) => ({
    ...previewMove(
      appointment,
      json.startAt,
      json.lineId && json.staffId ? { lineId: json.lineId, staffId: json.staffId } : undefined,
    ),
    version: 3,
  });
  // A day before, 10:00 in Kolkata.
  reminders = [
    {
      id: "r-1",
      channel: "email",
      hoursBefore: 24,
      sendAt: "2027-01-03T04:30:00+00:00",
      status: "scheduled",
      sentAt: null,
    },
    {
      id: "r-2",
      channel: "sms",
      hoursBefore: 24,
      sendAt: "2027-01-03T04:30:00+00:00",
      status: "scheduled",
      sentAt: null,
    },
  ];
  statusChange = (status, json) => {
    if (status === "cancelled") {
      reminders = reminders.map((r) => ({ ...r, status: "cancelled" }));
    }
    history = [
      ...history,
      {
        fromStatus: current.status,
        toStatus: status,
        changedBy: "Meera",
        reason: json.reason ?? null,
        late: false,
        changedAt: "2027-01-04T04:00:00Z",
      },
    ];
    current = {
      ...current,
      status,
      version: current.version + 1,
      cancelledReason: status === "cancelled" ? (json.reason ?? null) : current.cancelledReason,
    };
    return current;
  };
  billed = null;
  billing = () => {
    billed = { id: "i-1", invoiceNumber: "INV/2026-27/0001", status: "unpaid", grandTotal: 590 };
    current = { ...current, status: "completed", version: current.version + 1 };
    return { invoice: billed, appointment: current };
  };
  vi.mocked(apiFetch).mockImplementation(async (url, init) => {
    const path = String(url);
    if (path.startsWith("/api/v1/appointments?")) return { data: [current] } as never;
    if (path.endsWith("/reschedule")) return reschedule(init?.json as never) as never;
    if (path.endsWith("/history")) return { data: history } as never;
    if (path.endsWith("/reminders")) return { data: reminders } as never;
    if (path.endsWith("/invoice")) {
      return (init?.method === "POST" ? billing(init.json as never) : { data: billed }) as never;
    }
    const action = path.split("/").at(-1) ?? "";
    if (STATUS_OF[action]) return statusChange(STATUS_OF[action], init?.json as never) as never;
    throw new Error(`unexpected ${path}`);
  });
});

function renderCalendar(overrides: Partial<CalendarProps> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Calendar {...props} {...overrides} />
    </QueryClientProvider>,
  );
}

const PRIYA = "10:00 to 10:30, Priya, Haircut, Booked";
const dataTransfer = () => ({ setData: vi.fn(), effectAllowed: "", dropEffect: "" });

/** Drags a block to a column, dropped where the pointer is clientY px down. */
function drag(block: HTMLElement, column: HTMLElement, clientY: number) {
  const transfer = dataTransfer();
  fireEvent.dragStart(block, { clientY: 0, dataTransfer: transfer });
  fireEvent.dragOver(column, { clientY, dataTransfer: transfer });
  fireEvent.drop(column, { clientY, dataTransfer: transfer });
}

describe("Calendar", () => {
  it("shows the day's appointments in their staff member's column, on the branch's clock", async () => {
    renderCalendar();
    const asha = screen.getByRole("group", { name: "Asha" });
    expect(await within(asha).findByRole("button", { name: PRIYA })).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Ravi" })).queryByRole("button")).toBeNull();
    expect(apiFetch).toHaveBeenCalledWith(
      `/api/v1/appointments?from=2027-01-03T18%3A30%3A00.000Z&to=2027-01-04T18%3A30%3A00.000Z&branchId=${MAIN}`,
      expect.objectContaining({ headers: HEADERS }),
    );
  });

  it("moves an appointment dragged to another time and staff member", async () => {
    renderCalendar();
    const block = await screen.findByRole("button", { name: PRIYA });
    // Hours shown start at 09:00; 144px down is 11:00.
    drag(block, screen.getByRole("group", { name: "Ravi" }), 144);

    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith("/api/v1/appointments/a-1/reschedule", {
        method: "POST",
        headers: HEADERS,
        json: { startAt: "2027-01-04T05:30:00.000Z", version: 2, lineId: "l-1", staffId: RAVI },
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/11:00/)));
  });

  it("puts it back and says why when the move is refused", async () => {
    reschedule = () => {
      throw new ApiError(409, {
        code: "CONFLICT",
        message: "Someone else changed this appointment meanwhile. Reload it and try again.",
      });
    };
    renderCalendar();
    const block = await screen.findByRole("button", { name: PRIYA });
    drag(block, screen.getByRole("group", { name: "Asha" }), 180); // 11:30, same person

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Someone else changed this appointment meanwhile. Reload it and try again.",
      ),
    );
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/appointments/a-1/reschedule",
      expect.objectContaining({ json: { startAt: "2027-01-04T06:00:00.000Z", version: 2 } }),
    );
    const asha = screen.getByRole("group", { name: "Asha" });
    expect(await within(asha).findByRole("button", { name: PRIYA })).toBeTruthy();
  });

  it("moves it from its details too, without dragging", async () => {
    renderCalendar();
    fireEvent.click(await screen.findByRole("button", { name: PRIYA }));
    const dialog = await screen.findByRole("dialog", { name: "Priya" });
    expect(within(dialog).getByText("Haircut")).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText("Starts"), { target: { value: "12:00" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move" }));

    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith("/api/v1/appointments/a-1/reschedule", {
        method: "POST",
        headers: HEADERS,
        json: { startAt: "2027-01-04T06:30:00.000Z", version: 2 },
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("books at the free time clicked, with that staff member", async () => {
    renderCalendar();
    await screen.findByRole("button", { name: PRIYA });
    fireEvent.click(screen.getByRole("group", { name: "Asha" }), { clientY: 288 }); // 13:00

    const dialog = await screen.findByRole("dialog", { name: "New appointment" });
    expect((within(dialog).getByLabelText("Starts") as HTMLInputElement).value).toBe("13:00");
    expect((within(dialog).getByLabelText("Day") as HTMLInputElement).value).toBe("2027-01-04");
    expect(
      (within(dialog).getByRole("combobox", { name: "Who does service 1" }) as HTMLSelectElement)
        .value,
    ).toBe(ASHA);
    expect(
      (within(dialog).getByRole("button", { name: "Book" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("shows a week by day, the whole appointment in one block", async () => {
    renderCalendar();
    await screen.findByRole("button", { name: PRIYA });
    fireEvent.click(screen.getByRole("button", { name: "Week" }));

    const monday = screen.getByRole("group", { name: /^Mon/ });
    expect(
      await within(monday).findByRole("button", { name: /10:00 to 10:30, Priya, Haircut · Asha/ }),
    ).toBeTruthy();
    expect(apiFetch).toHaveBeenCalledWith(
      expect.stringContaining("from=2027-01-03T18%3A30%3A00.000Z&to=2027-01-10T18%3A30%3A00.000Z"),
      expect.anything(),
    );
  });

  it("only shows appointments to those who can't change them", async () => {
    renderCalendar({
      can: {
        create: false,
        update: false,
        searchCustomers: false,
        addCustomers: false,
        bill: false,
        viewInvoices: false,
      },
    });
    const block = await screen.findByRole("button", { name: PRIYA });
    expect(block.getAttribute("draggable")).toBe("false");
    expect(screen.queryByRole("button", { name: /New appointment/ })).toBeNull();

    fireEvent.click(block);
    const dialog = await screen.findByRole("dialog", { name: "Priya" });
    expect(within(dialog).queryByRole("button", { name: "Move" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Check in" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Cancel appointment" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Bill" })).toBeNull();
    expect(await within(dialog).findByText("Booked")).toBeTruthy();
  });

  it("checks a customer in from the details, and the history shows it", async () => {
    renderCalendar();
    fireEvent.click(await screen.findByRole("button", { name: PRIYA }));
    const dialog = await screen.findByRole("dialog", { name: "Priya" });
    const log = within(within(dialog).getByRole("region", { name: "History" }));
    expect((await log.findByText("Booked")).closest("li")?.textContent).toMatch(/Asha/);

    fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith("/api/v1/appointments/a-1/check-in", {
        method: "POST",
        headers: HEADERS,
        json: { version: 2 },
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Checked in."));
    expect(await within(dialog).findByRole("button", { name: "Start" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Complete" })).toBeTruthy();
    expect((await log.findByText("Checked in")).closest("li")?.textContent).toMatch(/Meera/);
  });

  it("cancels with a reason, and then offers nothing more", async () => {
    renderCalendar();
    fireEvent.click(await screen.findByRole("button", { name: PRIYA }));
    const dialog = await screen.findByRole("dialog", { name: "Priya" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel appointment" }));
    fireEvent.change(within(dialog).getByLabelText(/Why is it cancelled/), {
      target: { value: "Unwell" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel appointment" }));

    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith("/api/v1/appointments/a-1/cancel", {
        method: "POST",
        headers: HEADERS,
        json: { version: 2, reason: "Unwell" },
      }),
    );
    expect(await within(dialog).findByText("Cancelled: Unwell")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Check in" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Move" })).toBeNull();
    expect(await within(dialog).findByText("“Unwell”")).toBeTruthy();
  });

  it("shows its reminders, and that cancelling cancelled them", async () => {
    renderCalendar();
    fireEvent.click(await screen.findByRole("button", { name: PRIYA }));
    const dialog = await screen.findByRole("dialog", { name: "Priya" });
    const reminder = await within(dialog).findByRole("region", { name: "Reminders" });
    expect(within(reminder).getByText(/^Email: scheduled for Sun,? 3 Jan 10:00$/)).toBeTruthy();
    expect(within(reminder).getByText(/^SMS: scheduled for Sun,? 3 Jan 10:00$/)).toBeTruthy();
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/appointments/a-1/reminders",
      expect.objectContaining({ headers: HEADERS }),
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel appointment" }));
    fireEvent.change(within(dialog).getByLabelText(/Why is it cancelled/), {
      target: { value: "Unwell" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel appointment" }));
    await waitFor(() =>
      expect(
        within(within(dialog).getByRole("region", { name: "Reminders" })).getByText(
          /^Email: cancelled when something changed \(was due Sun,? 3 Jan 10:00\)$/,
        ),
      ).toBeTruthy(),
    );
  });

  it("says when no reminder is scheduled", async () => {
    reminders = [];
    renderCalendar();
    fireEvent.click(await screen.findByRole("button", { name: PRIYA }));
    const dialog = await screen.findByRole("dialog", { name: "Priya" });
    expect(
      await within(dialog).findByText(/^No reminder: the customer can't be reached on a channel/),
    ).toBeTruthy();
    expect(within(dialog).queryByRole("region", { name: "Reminders" })).toBeNull();
  });

  it("shows why a status change is refused", async () => {
    statusChange = () => {
      throw new ApiError(409, {
        code: "CONFLICT",
        message: "That can be done from the day of the appointment.",
      });
    };
    renderCalendar();
    fireEvent.click(await screen.findByRole("button", { name: PRIYA }));
    const dialog = await screen.findByRole("dialog", { name: "Priya" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Check in" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "That can be done from the day of the appointment.",
    );
    expect(within(dialog).getByRole("button", { name: "Check in" })).toBeTruthy();
  });

  it("bills it in one step after asking, then links to its invoice", async () => {
    renderCalendar();
    fireEvent.click(await screen.findByRole("button", { name: PRIYA }));
    const dialog = await screen.findByRole("dialog", { name: "Priya" });

    fireEvent.click(await within(dialog).findByRole("button", { name: "Bill" }));
    expect(within(dialog).getByText(/mark the appointment completed\?$/)).toBeTruthy();
    expect(apiFetch).not.toHaveBeenCalledWith(
      "/api/v1/appointments/a-1/invoice",
      expect.objectContaining({ method: "POST" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Create invoice" }));

    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith("/api/v1/appointments/a-1/invoice", {
        method: "POST",
        headers: HEADERS,
        json: { version: 2 },
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Billed: INV/2026-27/0001."));
    const invoice = await within(dialog).findByRole("region", { name: "Invoice" });
    expect(invoice.textContent).toMatch(/INV\/2026-27\/0001.*590.*Unpaid/);
    expect(within(invoice).getByRole("link", { name: "Open invoice" }).getAttribute("href")).toBe(
      "/invoices/i-1",
    );
    // Completed with it: no more status changes, and not billed twice.
    await waitFor(() => expect(within(dialog).queryByRole("button", { name: "Start" })).toBeNull());
    expect(within(dialog).queryByRole("button", { name: "Check in" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Bill" })).toBeNull();
  });

  it("bills with the customer's membership sessions, unless told not to", async () => {
    const usual = vi.mocked(apiFetch).getMockImplementation()!;
    vi.mocked(apiFetch).mockImplementation(async (url, init) =>
      String(url).endsWith("/memberships?usable=true")
        ? ({
            data: [
              {
                kind: "sessions",
                services: [
                  { serviceId: current.lines[0].serviceId, name: "x", sessions: 5, used: 1 },
                ],
              },
            ],
          } as never)
        : usual(url, init),
    );
    renderCalendar({ can: { ...props.can, useMemberships: true } });
    fireEvent.click(await screen.findByRole("button", { name: PRIYA }));
    const dialog = await screen.findByRole("dialog", { name: "Priya" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Bill" }));
    const box = await within(dialog).findByRole<HTMLInputElement>("checkbox", {
      name: /Use the customer's membership for/,
    });
    expect(box.checked).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Create invoice" }));
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith("/api/v1/appointments/a-1/invoice", {
        method: "POST",
        headers: HEADERS,
        json: { version: 2, useMemberships: true },
      }),
    );
  });

  it("shows the invoice an appointment already has instead of billing it", async () => {
    current = { ...appointment, status: "completed" };
    billed = { id: "i-9", invoiceNumber: "INV/2026-27/0009", status: "paid", grandTotal: 590 };
    renderCalendar();
    fireEvent.click(
      await screen.findByRole("button", { name: "10:00 to 10:30, Priya, Haircut, Completed" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Priya" });

    const invoice = await within(dialog).findByRole("region", { name: "Invoice" });
    expect(invoice.textContent).toMatch(/INV\/2026-27\/0009.*Paid/);
    expect(within(dialog).queryByRole("button", { name: "Bill" })).toBeNull();
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/appointments/a-1/invoice",
      expect.objectContaining({ headers: HEADERS }),
    );
  });

  it("says why billing is refused, and keeps the appointment as it was", async () => {
    billing = () => {
      throw new ApiError(409, {
        code: "CONFLICT",
        message: "It can be billed from the day of the appointment.",
      });
    };
    renderCalendar();
    fireEvent.click(await screen.findByRole("button", { name: PRIYA }));
    const dialog = await screen.findByRole("dialog", { name: "Priya" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Bill" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create invoice" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe(
      "It can be billed from the day of the appointment.",
    );
    expect(within(dialog).getByRole("button", { name: "Check in" })).toBeTruthy();
    expect(within(dialog).queryByRole("region", { name: "Invoice" })).toBeNull();
  });
});
