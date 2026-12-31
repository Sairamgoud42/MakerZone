import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
vi.mock("@/services/rate-limit", () => ({ takeRateLimits: vi.fn() }));
vi.mock("@/services/captcha", () => ({ verifyCaptcha: vi.fn() }));
vi.mock("@/modules/privacy/server", () => ({ recordBookingMarketingConsent: vi.fn() }));
const deposits = vi.hoisted(() => ({
  collectionAccountFor: vi.fn(),
  depositCheckout: vi.fn(),
  settleDeposit: vi.fn(),
}));
vi.mock("./deposits", async (original) => ({
  ...(await original<typeof import("./deposits")>()),
  ...deposits,
}));

import { logger } from "@/lib/logger";
import { recordBookingMarketingConsent } from "@/modules/privacy/server";
import { verifyCaptcha } from "@/services/captcha";
import { takeRateLimits } from "@/services/rate-limit";

import { bookOnline, checkDeposit, findPortalSlots, getPortalBusiness } from "./portal";

const T = "t-1";
const IP = { ip: "203.0.113.7" };
const INPUT = {
  branchId: "b-1",
  serviceId: "s-1",
  startAt: "2030-01-07T10:00:00+05:30",
  name: "Ravi",
  phone: "+919800000001",
  idempotencyKey: "key-0001",
  captchaToken: "tok",
};

beforeEach(() => {
  rpc.mockReset();
  for (const fn of Object.values(deposits)) fn.mockReset();
  vi.mocked(takeRateLimits).mockReset().mockResolvedValue(undefined);
  vi.mocked(verifyCaptcha).mockReset().mockResolvedValue(undefined);
  vi.mocked(recordBookingMarketingConsent).mockReset().mockResolvedValue(true);
});

describe("getPortalBusiness", () => {
  it("maps the offer", async () => {
    rpc.mockResolvedValue({
      data: {
        name: "Glow",
        currency: "INR",
        branches: [
          {
            id: "b-1",
            name: "Main",
            address: null,
            phone: null,
            time_zone: "Asia/Kolkata",
            services: [
              {
                id: "s-1",
                name: "Cut",
                description: null,
                category: "Hair",
                duration_min: 30,
                price: "400.00",
                staff: [{ id: "st-1", name: "Asha" }],
              },
            ],
          },
        ],
      },
      error: null,
    });
    await expect(getPortalBusiness(T, IP)).resolves.toEqual({
      name: "Glow",
      currency: "INR",
      branches: [
        {
          id: "b-1",
          name: "Main",
          address: {},
          phone: null,
          timeZone: "Asia/Kolkata",
          deposit: null,
          services: [
            {
              id: "s-1",
              name: "Cut",
              description: null,
              category: "Hair",
              durationMin: 30,
              price: 400,
              staff: [{ id: "st-1", name: "Asha" }],
            },
          ],
        },
      ],
    });
    expect(rpc).toHaveBeenCalledWith("portal_business", { p_tenant_id: T });
    expect(takeRateLimits).toHaveBeenCalledWith([
      { bucket: "portal.read.ip", key: `${T}:203.0.113.7`, windowSeconds: 600, max: 300 },
    ]);
  });

  it("is null when the portal is closed or has nothing to book", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(getPortalBusiness(T, {})).resolves.toBeNull();
    expect(takeRateLimits).toHaveBeenCalledWith([]);
    rpc.mockResolvedValue({ data: { name: "Glow", currency: "INR", branches: [] }, error: null });
    await expect(getPortalBusiness(T, {})).resolves.toBeNull();
  });
});

describe("findPortalSlots", () => {
  it("maps the times, and a closed portal to NOT_FOUND", async () => {
    rpc.mockResolvedValue({
      data: [{ start_at: "2030-01-07T04:30:00+00:00", local_start: "2030-01-07T10:00:00" }],
      error: null,
    });
    const query = { branchId: "b-1", serviceId: "s-1", date: "2030-01-07" };
    await expect(findPortalSlots(T, query, IP)).resolves.toEqual([
      { startAt: "2030-01-07T04:30:00+00:00", localStart: "2030-01-07T10:00:00" },
    ]);
    rpc.mockResolvedValue({ data: null, error: { code: "P0002", message: "service not found" } });
    await expect(findPortalSlots(T, query, IP)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Online booking is not available here.",
    });
  });
});

describe("bookOnline", () => {
  it("counts the limits, checks the CAPTCHA, then books", async () => {
    rpc.mockResolvedValue({
      data: {
        id: "a-1",
        status: "booked",
        start_at: "s",
        end_at: "e",
        local_start: "l",
        staff_name: "Asha",
      },
      error: null,
    });
    await expect(bookOnline(T, INPUT, IP)).resolves.toEqual({
      id: "a-1",
      status: "booked",
      startAt: "s",
      endAt: "e",
      localStart: "l",
      staffName: "Asha",
      deposit: null,
      checkout: null,
    });
    expect(takeRateLimits).toHaveBeenCalledWith([
      { bucket: "portal.book.ip", key: `${T}:203.0.113.7`, windowSeconds: 3600, max: 10 },
      { bucket: "portal.book.phone", key: `${T}:+919800000001`, windowSeconds: 86400, max: 5 },
      { bucket: "portal.book.business", key: T, windowSeconds: 3600, max: 60 },
    ]);
    expect(verifyCaptcha).toHaveBeenCalledWith("tok", "203.0.113.7");
    expect(rpc).toHaveBeenCalledWith("portal_book", {
      p_tenant_id: T,
      p_booking: {
        branch_id: "b-1",
        service_id: "s-1",
        staff_id: null,
        start_at: "2030-01-07T10:00:00+05:30",
        name: "Ravi",
        phone: "+919800000001",
        email: null,
        notes: null,
        idempotency_key: "key-0001",
      },
      p_ip: "203.0.113.7",
    });
    expect(recordBookingMarketingConsent).not.toHaveBeenCalled();
  });

  it("records the customer's yes to offers, and books even when that fails (Task 12.8)", async () => {
    const booked = { id: "a-1", status: "booked", start_at: "s", end_at: "e", local_start: "l" };
    rpc.mockResolvedValue({ data: booked, error: null });
    await bookOnline(T, { ...INPUT, marketingConsent: true }, IP);
    expect(recordBookingMarketingConsent).toHaveBeenCalledWith(T, "a-1");

    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    vi.mocked(recordBookingMarketingConsent).mockRejectedValueOnce(new Error("db down"));
    await expect(bookOnline(T, { ...INPUT, marketingConsent: true }, IP)).resolves.toMatchObject({
      id: "a-1",
    });
    expect(warn).toHaveBeenCalledWith("booking marketing consent not recorded", expect.anything());

    vi.mocked(recordBookingMarketingConsent).mockClear();
    await bookOnline(T, { ...INPUT, marketingConsent: false }, IP);
    expect(recordBookingMarketingConsent).not.toHaveBeenCalled();
  });

  it("books nothing over a limit or without a CAPTCHA", async () => {
    vi.mocked(takeRateLimits).mockRejectedValueOnce(new Error("limited"));
    await expect(bookOnline(T, INPUT, IP)).rejects.toThrow("limited");
    vi.mocked(verifyCaptcha).mockRejectedValueOnce(new Error("robot"));
    await expect(bookOnline(T, INPUT, IP)).rejects.toThrow("robot");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("says a taken time plainly, without who is busy", async () => {
    for (const code of ["MZ022", "23P01"]) {
      rpc.mockResolvedValue({ data: null, error: { code, message: "Cut: Asha is not free then" } });
      await expect(bookOnline(T, INPUT, IP)).rejects.toMatchObject({
        code: "SLOT_UNAVAILABLE",
        message: "That time has just been taken. Please choose another time.",
      });
    }
  });

  it("keeps the business's plan limits to itself", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "MZ016", message: "your plan allows 500 appointments", details: "{}" },
    });
    await expect(bookOnline(T, INPUT, IP)).rejects.toMatchObject({
      code: "QUOTA_EXCEEDED",
      message: "This business can't take online bookings right now. Please call them instead.",
      details: undefined,
    });
  });

  it("shows the database's field problems", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "choose a service" } });
    await expect(bookOnline(T, INPUT, IP)).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message: "Choose a service.",
    });
  });
});

describe("deposits (Task 10.6)", () => {
  const DEPOSIT = {
    id: "dep-1",
    amount: "200.00",
    currency: "INR",
    status: "pending",
    expires_at: "2099-01-07T10:15:00Z",
    order_id: "order_1",
  };
  const RESULT = {
    id: "a-1",
    status: "booked",
    start_at: "s",
    end_at: "e",
    local_start: "l",
    staff_name: null,
    business_name: "Glow",
    service_name: "Cut",
    deposit: DEPOSIT,
  };
  const CHECKOUT = { keyId: "rzp_test_glow01", orderId: "order_1" };
  const BOOKED_DEPOSIT = {
    id: "dep-1",
    amount: 200,
    currency: "INR",
    status: "pending",
    expiresAt: "2099-01-07T10:15:00Z",
  };

  it("shows each branch's deposit", async () => {
    rpc.mockResolvedValue({
      data: {
        name: "Glow",
        currency: "INR",
        branches: [
          {
            id: "b-1",
            name: "Main",
            address: null,
            phone: null,
            time_zone: "Asia/Kolkata",
            deposit: { type: "fixed", value: "200.00" },
            services: [],
          },
        ],
      },
      error: null,
    });
    const business = await getPortalBusiness(T, IP);
    expect(business?.branches[0]?.deposit).toEqual({ type: "fixed", value: 200 });
  });

  it("books with the deposit to pay and what Checkout opens with", async () => {
    rpc.mockResolvedValue({ data: RESULT, error: null });
    deposits.depositCheckout.mockResolvedValue(CHECKOUT);
    await expect(bookOnline(T, INPUT, IP)).resolves.toMatchObject({
      id: "a-1",
      deposit: BOOKED_DEPOSIT,
      checkout: CHECKOUT,
    });
    expect(deposits.depositCheckout).toHaveBeenCalledWith(T, DEPOSIT, {
      businessName: "Glow",
      serviceName: "Cut",
    });
  });

  it("refuses the same booking again once it wasn't kept", async () => {
    rpc.mockResolvedValue({
      data: { ...RESULT, status: "cancelled", deposit: { ...DEPOSIT, status: "expired" } },
      error: null,
    });
    await expect(bookOnline(T, INPUT, IP)).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("book again"),
    });
    expect(deposits.depositCheckout).not.toHaveBeenCalled();
  });

  it("asks Razorpay after Checkout, then gives the booking as it now is", async () => {
    const account = { publicKey: "rzp_test_glow01" };
    deposits.collectionAccountFor.mockResolvedValue(account);
    deposits.settleDeposit.mockResolvedValue("paid");
    rpc.mockResolvedValueOnce({ data: RESULT, error: null }).mockResolvedValueOnce({
      data: { ...RESULT, deposit: { ...DEPOSIT, status: "paid" } },
      error: null,
    });
    deposits.depositCheckout.mockResolvedValue(null);

    await expect(checkDeposit(T, "a-1", IP)).resolves.toMatchObject({
      deposit: { status: "paid" },
      checkout: null,
    });
    expect(rpc).toHaveBeenCalledWith("portal_booking", { p_tenant_id: T, p_appointment_id: "a-1" });
    expect(deposits.settleDeposit).toHaveBeenCalledWith(
      { id: "dep-1", tenantId: T, orderId: "order_1", status: "pending" },
      account,
    );
    expect(takeRateLimits).toHaveBeenCalledWith([
      { bucket: "portal.deposit.ip", key: `${T}:203.0.113.7`, windowSeconds: 600, max: 120 },
      { bucket: "portal.deposit.booking", key: `${T}:a-1`, windowSeconds: 600, max: 30 },
    ]);
  });

  it("gives the booking as it was when Razorpay fails, and skips what needs no check", async () => {
    deposits.collectionAccountFor.mockResolvedValue({});
    deposits.settleDeposit.mockRejectedValue(new Error("Razorpay is down"));
    deposits.depositCheckout.mockResolvedValue(CHECKOUT);
    rpc.mockResolvedValue({ data: RESULT, error: null });
    await expect(checkDeposit(T, "a-1", {})).resolves.toMatchObject({
      deposit: { status: "pending" },
      checkout: CHECKOUT,
    });

    deposits.settleDeposit.mockReset();
    rpc.mockResolvedValue({
      data: { ...RESULT, deposit: { ...DEPOSIT, order_id: null } },
      error: null,
    });
    await checkDeposit(T, "a-1", {});
    rpc.mockResolvedValue({ data: { ...RESULT, deposit: null }, error: null });
    await expect(checkDeposit(T, "a-1", {})).resolves.toMatchObject({
      deposit: null,
      checkout: null,
    });
    expect(deposits.settleDeposit).not.toHaveBeenCalled();
  });

  it("is NOT_FOUND for a booking not made online here", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "P0002", message: "booking not found" } });
    await expect(checkDeposit(T, "a-9", IP)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Booking not found.",
    });
  });
});
