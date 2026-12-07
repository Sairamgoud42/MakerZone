/**
 * The calendar in a browser-like DOM: the API is mocked; everything else is
 * the real screen. jsdom lays nothing out (every box is at 0,0), so a pointer
 * at clientY is (clientY / 1.2) minutes below the first hour shown.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "@/lib/query";
import { previewMove, type Appointment } from "@/modules/appointments";

import { Calendar, type CalendarProps } from "./calendar";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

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
  can: { create: true, update: true, searchCustomers: true, addCustomers: true },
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

beforeEach(() => {
  reschedule = (json) => ({
    ...previewMove(
      appointment,
      json.startAt,
      json.lineId && json.staffId ? { lineId: json.lineId, staffId: json.staffId } : undefined,
    ),
    version: 3,
  });
  vi.mocked(apiFetch).mockImplementation(async (url, init) => {
    if (String(url).startsWith("/api/v1/appointments?")) return { data: [appointment] } as never;
    if (String(url).endsWith("/reschedule")) return reschedule(init?.json as never) as never;
    throw new Error(`unexpected ${String(url)}`);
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
      can: { create: false, update: false, searchCustomers: false, addCustomers: false },
    });
    const block = await screen.findByRole("button", { name: PRIYA });
    expect(block.getAttribute("draggable")).toBe("false");
    expect(screen.queryByRole("button", { name: /New appointment/ })).toBeNull();

    fireEvent.click(block);
    const dialog = await screen.findByRole("dialog", { name: "Priya" });
    expect(within(dialog).queryByRole("button", { name: "Move" })).toBeNull();
  });
});
