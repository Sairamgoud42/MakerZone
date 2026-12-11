/**
 * The booking portal's form in a browser-like DOM: the API and the Turnstile
 * widget are mocked; everything else is the real form. "Now" is Monday
 * 4 January 2027, 08:30 in Kolkata.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "@/lib/query";
import type { PortalBooking, PortalBusiness, PortalSlot } from "@/modules/appointments";

import { BookingPortal } from "./booking-portal";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
vi.mock("@/components/shared/turnstile", () => ({
  Turnstile: ({ onToken }: { onToken: (token: string | undefined) => void }) => (
    <button type="button" onClick={() => onToken("captcha-token")}>
      I am human
    </button>
  ),
}));

const MAIN = "0f8fad5b-d9cb-469f-a165-70867728950e";
const ASHA = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const HAIRCUT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const COLOUR = "6fa459ea-ee8a-4ca4-894e-db77e160355e";

const business: PortalBusiness = {
  name: "Glow Salon",
  currency: "INR",
  branches: [
    {
      id: MAIN,
      name: "Main",
      address: { line1: "12 MG Road", city: "Bengaluru" },
      phone: "+919800000000",
      timeZone: "Asia/Kolkata",
      services: [
        {
          id: HAIRCUT,
          name: "Haircut",
          description: "Wash and cut",
          category: "Hair",
          durationMin: 30,
          price: 500,
          staff: [{ id: ASHA, name: "Asha" }],
        },
        {
          id: COLOUR,
          name: "Colour",
          description: null,
          category: "Hair",
          durationMin: 90,
          price: 2500,
          staff: [],
        },
      ],
    },
  ],
};

const TEN: PortalSlot = { startAt: "2027-01-04T04:30:00Z", localStart: "2027-01-04T10:00:00" };
const HALF_PAST: PortalSlot = {
  startAt: "2027-01-04T05:00:00Z",
  localStart: "2027-01-04T10:30:00",
};

const booked: PortalBooking = {
  id: "a-1",
  status: "booked",
  startAt: TEN.startAt,
  endAt: "2027-01-04T05:00:00Z",
  localStart: TEN.localStart,
  staffName: "Asha",
};

const fetchMock = vi.mocked(apiFetch);
/** The slots asked for (their query strings), in order. */
let slotQueries: URLSearchParams[];
/** The bookings sent (their bodies), in order. */
let bookings: Record<string, unknown>[];

function serve({
  slots = () => [TEN, HALF_PAST],
  book = () => booked,
}: {
  slots?: (query: URLSearchParams) => PortalSlot[];
  book?: () => PortalBooking | ApiError;
} = {}) {
  fetchMock.mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://glow.localhost");
    if (url.pathname === "/api/public/booking/slots") {
      slotQueries.push(url.searchParams);
      return { data: slots(url.searchParams) } as never;
    }
    if (url.pathname === "/api/public/booking" && init?.method === "POST") {
      bookings.push(init.json as Record<string, unknown>);
      const result = book();
      if (result instanceof ApiError) throw result;
      return { data: result } as never;
    }
    throw new Error(`Unexpected request: ${String(input)}`);
  });
}

function renderPortal(siteKey?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <BookingPortal business={business} siteKey={siteKey} />
    </QueryClientProvider>,
  );
}

const submit = () => screen.getByRole("button", { name: "Request booking" });
const isDisabled = (element: HTMLElement) => (element as HTMLButtonElement).disabled;
const pressed = (element: HTMLElement) => element.getAttribute("aria-pressed");

function fillDetails() {
  fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Kavya" } });
  fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "98765 43210" } });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-04T03:00:00Z") });
  fetchMock.mockReset();
  slotQueries = [];
  bookings = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe("BookingPortal", () => {
  it("lists the branch's services with their length and price", () => {
    serve();
    renderPortal();

    expect(screen.getByText(/12 MG Road/)).toBeTruthy();
    expect(screen.getByRole("radio", { name: /^Haircut.*30 min · ₹500$/ })).toBeTruthy();
    expect(screen.getByText("Wash and cut")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /^Colour.*90 min · ₹2,500$/ })).toBeTruthy();
    // No times to show until a service is chosen.
    expect(screen.queryByLabelText("Day", { exact: true })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(isDisabled(submit())).toBe(true);
  });

  it("books a free time today and shows what was booked", async () => {
    serve();
    renderPortal();

    fireEvent.click(screen.getByRole("radio", { name: /^Haircut/ }));
    const ten = await screen.findByRole("button", { name: "10:00 AM" });
    expect(Object.fromEntries(slotQueries[0]!)).toEqual({
      branchId: MAIN,
      serviceId: HAIRCUT,
      date: "2027-01-04",
    });
    expect((screen.getByLabelText("Day", { exact: true }) as HTMLInputElement).value).toBe(
      "2027-01-04",
    );
    expect(isDisabled(screen.getByRole("button", { name: "Previous day" }))).toBe(true);

    fireEvent.click(ten);
    expect(pressed(ten)).toBe("true");
    expect(isDisabled(submit())).toBe(true);
    fillDetails();
    expect(screen.getByTestId("booking-summary").textContent).toBe(
      "Haircut · Mon, 4 Jan at 10:00 AM · ₹500",
    );
    fireEvent.click(submit());

    const done = await screen.findByRole("region", { name: "Booking requested" });
    expect(done.textContent).toContain("Haircut on Monday, 4 January 2027 at 10:00 AM with Asha.");
    expect(done.textContent).toContain("Glow Salon will confirm it with you.");
    expect(bookings).toEqual([
      {
        branchId: MAIN,
        serviceId: HAIRCUT,
        staffId: null,
        startAt: TEN.startAt,
        name: "Kavya",
        phone: "98765 43210",
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    ]);

    // Another booking starts afresh, with a new idempotency key.
    fireEvent.click(within(done).getByRole("button", { name: "Book another appointment" }));
    fireEvent.click(await screen.findByRole("button", { name: "10:30 AM" }));
    fireEvent.click(submit());
    await screen.findByRole("region", { name: "Booking requested" });
    expect(bookings[1]!.idempotencyKey).not.toBe(bookings[0]!.idempotencyKey);
  });

  it("asks for a staff member's times, and moves day by day", async () => {
    serve({ slots: (query) => (query.get("date") === "2027-01-04" ? [TEN] : []) });
    renderPortal();

    fireEvent.click(screen.getByRole("radio", { name: /^Haircut/ }));
    await screen.findByRole("button", { name: "10:00 AM" });
    fireEvent.change(screen.getByLabelText("Staff member"), { target: { value: ASHA } });
    await waitFor(() => expect(slotQueries).toHaveLength(2));
    expect(slotQueries[1]!.get("staffId")).toBe(ASHA);

    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    expect((await screen.findByTestId("no-slots")).textContent).toBe(
      "No free times on Tue, 5 Jan. Try another day.",
    );
    expect(slotQueries.at(-1)!.get("date")).toBe("2027-01-05");
    expect(isDisabled(screen.getByRole("button", { name: "Previous day" }))).toBe(false);

    // A service nobody in particular is offered for: no staff choice.
    fireEvent.click(screen.getByRole("radio", { name: /^Colour/ }));
    expect(screen.queryByLabelText("Staff member")).toBeNull();
  });

  it("fetches the times again when the chosen one was just taken", async () => {
    let taken = false;
    serve({
      slots: () => (taken ? [HALF_PAST] : [TEN, HALF_PAST]),
      book: () => {
        taken = true;
        return new ApiError(409, {
          code: "SLOT_UNAVAILABLE",
          message: "That time has just been taken. Please choose another time.",
        });
      },
    });
    renderPortal();

    fireEvent.click(screen.getByRole("radio", { name: /^Haircut/ }));
    fireEvent.click(await screen.findByRole("button", { name: "10:00 AM" }));
    fillDetails();
    fireEvent.click(submit());

    expect((await screen.findByRole("alert")).textContent).toBe(
      "That time has just been taken. Please choose another time.",
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "10:00 AM" })).toBeNull());
    expect(pressed(screen.getByRole("button", { name: "10:30 AM" }))).toBe("false");
    expect(isDisabled(submit())).toBe(true);
  });

  it("shows the fields' own messages when the details are refused", async () => {
    serve({
      book: () =>
        new ApiError(422, {
          code: "VALIDATION_FAILED",
          message: "Invalid request",
          details: {
            issues: [{ message: "Enter a valid phone number, e.g. 98765 43210." }],
          },
        }),
    });
    renderPortal();

    fireEvent.click(screen.getByRole("radio", { name: /^Haircut/ }));
    fireEvent.click(await screen.findByRole("button", { name: "10:00 AM" }));
    fillDetails();
    fireEvent.click(submit());

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Enter a valid phone number, e.g. 98765 43210.",
    );
  });

  it("needs the CAPTCHA when the site has one, and a new one after each attempt", async () => {
    serve({
      book: () =>
        new ApiError(429, { code: "RATE_LIMITED", message: "Too many requests. Try again later." }),
    });
    renderPortal("1x00000000000000000000AA");

    fireEvent.click(screen.getByRole("radio", { name: /^Haircut/ }));
    fireEvent.click(await screen.findByRole("button", { name: "10:00 AM" }));
    fillDetails();
    expect(isDisabled(submit())).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "I am human" }));
    expect(isDisabled(submit())).toBe(false);
    fireEvent.click(submit());

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Too many requests. Try again later.",
    );
    expect(bookings[0]).toMatchObject({ captchaToken: "captcha-token" });
    // The token was used: the customer solves a fresh one before trying again.
    expect(isDisabled(submit())).toBe(true);
  });
});
