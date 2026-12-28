import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/errors";
import { listCustomerBookings, requireCustomer } from "@/modules/appointments/server";

import { GET } from "./route";

vi.mock("@/modules/appointments/server", async (original) => ({
  ...(await original<typeof import("@/modules/appointments/server")>()),
  requireCustomer: vi.fn(),
  listCustomerBookings: vi.fn(),
}));

const get = () =>
  GET(
    new Request("http://glow.localhost/api/public/me/bookings", {
      headers: { "x-mz-site-tenant-id": "t-1", cookie: "mz_customer=x" },
    }),
    undefined,
  );

beforeEach(() => {
  vi.mocked(requireCustomer).mockReset();
  vi.mocked(listCustomerBookings).mockReset();
});

describe("GET /api/public/me/bookings", () => {
  it("is 401 when signed out", async () => {
    vi.mocked(requireCustomer).mockRejectedValue(new AppError("UNAUTHENTICATED"));
    const res = await get();
    expect(res.status).toBe(401);
    expect(listCustomerBookings).not.toHaveBeenCalled();
  });

  it("lists the signed-in customer's bookings, never cached", async () => {
    vi.mocked(requireCustomer).mockResolvedValue({
      tenantId: "t-1",
      customer: { customerId: "c-1", name: "Kiran", phone: "+919800000001", email: null },
    });
    vi.mocked(listCustomerBookings).mockResolvedValue([]);
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: { customer: { name: "Kiran", phone: "+919800000001", email: null }, bookings: [] },
    });
    expect(listCustomerBookings).toHaveBeenCalledWith("t-1", "c-1", {
      ip: undefined,
      userAgent: undefined,
    });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });
});
