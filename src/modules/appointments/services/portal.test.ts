import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
vi.mock("@/services/rate-limit", () => ({ takeRateLimits: vi.fn() }));
vi.mock("@/services/captcha", () => ({ verifyCaptcha: vi.fn() }));

import { verifyCaptcha } from "@/services/captcha";
import { takeRateLimits } from "@/services/rate-limit";

import { bookOnline, findPortalSlots, getPortalBusiness } from "./portal";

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
  vi.mocked(takeRateLimits).mockReset().mockResolvedValue(undefined);
  vi.mocked(verifyCaptcha).mockReset().mockResolvedValue(undefined);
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
