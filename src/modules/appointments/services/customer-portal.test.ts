import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const dispatchSoon = vi.hoisted(() => vi.fn());
const takeRateLimits = vi.hoisted(() => vi.fn());
const verifyCaptcha = vi.hoisted(() => vi.fn());
const refundEndedBooking = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
vi.mock("@/modules/notifications/server", () => ({ dispatchSoon }));
vi.mock("@/services/rate-limit", () => ({ takeRateLimits }));
vi.mock("@/services/captcha", () => ({ verifyCaptcha }));
vi.mock("./deposits", () => ({ refundEndedBooking }));

import {
  cancelCustomerBooking,
  customerFromSession,
  listCustomerBookings,
  requireCustomer,
  sendCustomerCode,
  signOutCustomer,
  verifyCustomerCode,
} from "./customer-portal";

const T = "t-1";
const TOKEN = "a".repeat(64);
const CALLER = { ip: "203.0.113.7", userAgent: "Mozilla/5.0" };
const BOOKING = {
  id: "a-1",
  status: "cancelled",
  start_at: "2030-01-07T04:30:00+00:00",
  end_at: "2030-01-07T05:00:00+00:00",
  local_start: "2030-01-07T10:00:00",
  branch_name: "Main",
  branch_phone: " ",
  staff_name: "Asha",
  services: "Cut",
  total: "400.00",
  currency: "INR",
  deposit: {
    amount: "200.00",
    currency: "INR",
    status: "refunding",
    refund_amount: "100.00",
    refund_reason: "cancelled",
  },
  cancel: { allowed: false, until: "2030-01-06T04:30:00+00:00", refund: null, reason: "status" },
};

beforeEach(() => {
  for (const fn of [rpc, dispatchSoon, takeRateLimits, verifyCaptcha, refundEndedBooking])
    fn.mockReset();
});

describe("sendCustomerCode", () => {
  it("checks the limits and the CAPTCHA, then sends the code", async () => {
    rpc.mockResolvedValue({ data: { sent: true, channel: "email" }, error: null });
    await sendCustomerCode(T, { phone: "+919800000001", captchaToken: "c" }, CALLER);
    expect(takeRateLimits).toHaveBeenCalledWith([
      { bucket: "portal.code.ip", key: "t-1:203.0.113.7", windowSeconds: 3600, max: 10 },
      { bucket: "portal.code.business", key: T, windowSeconds: 3600, max: 100 },
    ]);
    expect(verifyCaptcha).toHaveBeenCalledWith("c", "203.0.113.7");
    expect(rpc).toHaveBeenCalledWith("customer_login_start", {
      p_tenant_id: T,
      p_phone: "+919800000001",
    });
    expect(dispatchSoon).toHaveBeenCalledOnce();
  });

  it("answers the same for a number that isn't a customer's", async () => {
    rpc.mockResolvedValue({ data: { sent: false, reason: "unknown" }, error: null });
    await expect(sendCustomerCode(T, { phone: "+919811111111" }, {})).resolves.toBeUndefined();
    expect(dispatchSoon).not.toHaveBeenCalled();
  });

  it("is RATE_LIMITED after 5 codes in the hour", async () => {
    rpc.mockResolvedValue({ data: { sent: false, reason: "too_many" }, error: null });
    await expect(sendCustomerCode(T, { phone: "+919800000001" }, {})).rejects.toMatchObject({
      code: "RATE_LIMITED",
      details: { retryAfterSeconds: 3600 },
    });
  });

  it("is NOT_FOUND where bookings are off", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "P0002", message: "this business takes no online bookings" },
    });
    await expect(sendCustomerCode(T, { phone: "+919800000001" }, {})).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Online booking is not available here.",
    });
  });
});

describe("verifyCustomerCode", () => {
  it("gives the session's token", async () => {
    rpc.mockResolvedValue({
      data: { ok: true, token: TOKEN, expires_at: "2030-02-06T00:00:00Z", customer_id: "c-1" },
      error: null,
    });
    await expect(
      verifyCustomerCode(T, { phone: "+919800000001", code: "123456" }, CALLER),
    ).resolves.toEqual({ token: TOKEN, expiresAt: "2030-02-06T00:00:00Z" });
    expect(rpc).toHaveBeenCalledWith("customer_login_verify", {
      p_tenant_id: T,
      p_phone: "+919800000001",
      p_code: "123456",
      p_ip: "203.0.113.7",
      p_user_agent: "Mozilla/5.0",
    });
  });

  it("refuses a wrong, expired or used code with one message", async () => {
    rpc.mockResolvedValue({ data: { ok: false }, error: null });
    await expect(
      verifyCustomerCode(T, { phone: "+919800000001", code: "000000" }, {}),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message: "That code isn't right, or it has expired. Check it, or ask for a new one.",
    });
  });
});

describe("sessions", () => {
  it("doesn't ask the database about a token that can't be one", async () => {
    await expect(customerFromSession(T, undefined)).resolves.toBeNull();
    await expect(customerFromSession(T, "nope")).resolves.toBeNull();
    await signOutCustomer(T, "nope");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is the customer the database says", async () => {
    rpc.mockResolvedValue({
      data: { customer_id: "c-1", name: "Kiran", phone: "+919800000001", email: null },
      error: null,
    });
    await expect(customerFromSession(T, TOKEN)).resolves.toEqual({
      customerId: "c-1",
      name: "Kiran",
      phone: "+919800000001",
      email: null,
    });
  });

  it("is UNAUTHENTICATED on the site without one", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const request = new Request("http://glow.localhost/api/public/me/bookings", {
      headers: { "x-mz-site-tenant-id": T, cookie: `other=1; mz_customer=${TOKEN}` },
    });
    await expect(requireCustomer(request)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(rpc).toHaveBeenCalledWith("customer_session", { p_tenant_id: T, p_token: TOKEN });
  });
});

describe("bookings", () => {
  it("maps them", async () => {
    rpc.mockResolvedValue({ data: [BOOKING], error: null });
    const [b] = await listCustomerBookings(T, "c-1", CALLER);
    expect(b).toEqual({
      id: "a-1",
      status: "cancelled",
      startAt: "2030-01-07T04:30:00+00:00",
      endAt: "2030-01-07T05:00:00+00:00",
      localStart: "2030-01-07T10:00:00",
      branchName: "Main",
      branchPhone: null,
      staffName: "Asha",
      services: "Cut",
      total: 400,
      currency: "INR",
      deposit: {
        amount: 200,
        currency: "INR",
        status: "refunding",
        refundAmount: 100,
        refundReason: "cancelled",
      },
      cancel: {
        allowed: false,
        until: "2030-01-06T04:30:00+00:00",
        refund: null,
        reason: "status",
      },
    });
  });

  it("refunds a cancelled booking's deposit straight away, then reads it again", async () => {
    rpc.mockResolvedValueOnce({ data: BOOKING, error: null }).mockResolvedValueOnce({
      data: [{ ...BOOKING, deposit: { ...BOOKING.deposit, status: "refunded" } }],
      error: null,
    });
    refundEndedBooking.mockResolvedValue(true);
    const b = await cancelCustomerBooking(T, "c-1", "a-1", { reason: "Unwell" }, CALLER);
    expect(rpc).toHaveBeenNthCalledWith(1, "customer_cancel_booking", {
      p_tenant_id: T,
      p_customer_id: "c-1",
      p_appointment_id: "a-1",
      p_reason: "Unwell",
    });
    expect(refundEndedBooking).toHaveBeenCalledWith(T, "a-1");
    expect(dispatchSoon).toHaveBeenCalledOnce();
    expect(b.deposit?.status).toBe("refunded");
  });

  it("keeps the answer when the refund is left to the deposit job", async () => {
    rpc.mockResolvedValueOnce({ data: BOOKING, error: null });
    refundEndedBooking.mockResolvedValue(false);
    const b = await cancelCustomerBooking(T, "c-1", "a-1", {}, {});
    expect(rpc).toHaveBeenCalledOnce();
    expect(b.deposit?.status).toBe("refunding");
  });

  it("is CONFLICT when it's too late online", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: {
        code: "MZ025",
        message: "it is too late to cancel online: please call the business",
      },
    });
    await expect(cancelCustomerBooking(T, "c-1", "a-1", {}, {})).rejects.toMatchObject({
      code: "CONFLICT",
      message: "It is too late to cancel online: please call the business.",
    });
  });

  it("is NOT_FOUND for someone else's booking", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "P0002", message: "booking not found" } });
    await expect(cancelCustomerBooking(T, "c-1", "a-9", {}, {})).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Booking not found.",
    });
  });
});
