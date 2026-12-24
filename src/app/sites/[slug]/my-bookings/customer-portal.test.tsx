/**
 * The customer portal in a browser-like DOM: the API, the router and the
 * Turnstile widget are mocked; everything else is the real page.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "@/lib/query";
import type { CustomerBooking } from "@/modules/appointments";

import { CustomerSignIn, MyBookings } from "./customer-portal";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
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

const fetchMock = vi.mocked(apiFetch);
const later = new Date(Date.now() + 14 * 86_400_000);
const booking = (over: Partial<CustomerBooking> = {}): CustomerBooking => ({
  id: "a-1",
  status: "confirmed",
  startAt: later.toISOString(),
  endAt: new Date(later.getTime() + 1_800_000).toISOString(),
  localStart: "2030-01-07T10:00:00",
  branchName: "Main",
  branchPhone: "+919876543210",
  staffName: "Asha",
  services: "Cut",
  total: 400,
  currency: "INR",
  deposit: { amount: 200, currency: "INR", status: "paid", refundAmount: null, refundReason: null },
  cancel: { allowed: true, until: later.toISOString(), refund: 100, reason: null },
  ...over,
});

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  fetchMock.mockReset();
  refresh.mockReset();
});

describe("signing in", () => {
  it("sends a code to the number, then signs in with it", async () => {
    fetchMock.mockResolvedValue({ data: {} });
    wrap(<CustomerSignIn siteKey="site-key" />);
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "98000 00001" } });
    const send = screen.getByRole("button", { name: "Send me a code" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "I am human" }));
    fireEvent.click(send);

    await screen.findByTestId("code-sent");
    expect(fetchMock).toHaveBeenCalledWith("/api/public/customer/otp/send", {
      method: "POST",
      json: { phone: "98000 00001", captchaToken: "captcha-token" },
    });
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "12a3456" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenLastCalledWith("/api/public/customer/otp/verify", {
      method: "POST",
      json: { phone: "98000 00001", code: "123456" },
    });
  });

  it("says when the code is wrong", async () => {
    fetchMock.mockImplementation(async (input) => {
      if (input === "/api/public/customer/otp/verify") {
        throw new ApiError(422, {
          code: "VALIDATION_FAILED",
          message: "That code isn't right, or it has expired. Check it, or ask for a new one.",
        });
      }
      return { data: {} };
    });
    wrap(<CustomerSignIn />);
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "9800000001" } });
    fireEvent.click(screen.getByRole("button", { name: "Send me a code" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That code isn't right, or it has expired. Check it, or ask for a new one.",
    );
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("my bookings", () => {
  it("lists them and cancels one, saying what of the deposit comes back", async () => {
    let cancelled = false;
    fetchMock.mockImplementation(async (input) => {
      if (input === "/api/public/me/bookings/a-1/cancel") {
        cancelled = true;
        return { data: booking({ status: "cancelled" }) };
      }
      return {
        data: {
          bookings: cancelled
            ? [
                booking({
                  status: "cancelled",
                  cancel: { allowed: false, until: "", refund: null, reason: "status" },
                }),
              ]
            : [
                booking(),
                booking({
                  id: "a-2",
                  services: "Colour",
                  deposit: null,
                  cancel: { allowed: false, until: "", refund: null, reason: "late" },
                }),
              ],
        },
      };
    });
    wrap(<MyBookings name="Kiran" />);
    expect((await screen.findByTestId("signed-in-as")).textContent).toBe("Signed in as Kiran");
    await screen.findAllByTestId("my-booking");
    expect(screen.getByTestId("my-booking-late").textContent).toBe(
      "It's too late to cancel online. To cancel or change it, call Main on +919876543210.",
    );
    expect(screen.getByTestId("my-booking-deposit").textContent).toBe("Deposit of ₹200 paid.");

    fireEvent.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(screen.getByTestId("cancel-confirm").textContent).toContain(
      "Cancel this booking? ₹100 of your deposit of ₹200 is refunded.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
    await screen.findByText("Past and cancelled");
    expect(screen.getByTestId("no-upcoming")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("/api/public/me/bookings/a-1/cancel", {
      method: "POST",
      json: {},
    });
  });

  it("signs out", async () => {
    fetchMock.mockResolvedValue({ data: { bookings: [] } });
    wrap(<MyBookings name="Kiran" />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith("/api/public/customer/logout", { method: "POST" });
  });
});
