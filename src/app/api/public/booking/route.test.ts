import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/errors";
import { bookOnline, getPortalBusiness } from "@/modules/appointments/server";

import { GET, POST } from "./route";

vi.mock("@/modules/appointments/server", () => ({
  bookOnline: vi.fn(),
  getPortalBusiness: vi.fn(),
}));

const SITE = { "x-mz-site-tenant-id": "t-1", "x-forwarded-for": "203.0.113.7" };
const BODY = {
  branchId: "1b4e28ba-2fa1-41d2-883f-0016d3cca427",
  serviceId: "6fa459ea-ee8a-4ca4-894e-db77e160355e",
  startAt: "2030-01-07T10:00:00+05:30",
  name: "Ravi",
  phone: "98000 00001",
};

const post = (headers: Record<string, string>, body: unknown = BODY) =>
  POST(
    new Request("http://glow.localhost/api/public/booking", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    undefined,
  );

beforeEach(() => {
  vi.mocked(bookOnline).mockReset();
  vi.mocked(getPortalBusiness).mockReset();
});

describe("GET /api/public/booking", () => {
  it("is 404 away from a business's own host", async () => {
    const res = await GET(new Request("http://app.localhost/api/public/booking"), undefined);
    expect(res.status).toBe(404);
    expect(getPortalBusiness).not.toHaveBeenCalled();
  });

  it("answers the offer of the business the proxy resolved", async () => {
    const offer = { name: "Glow", currency: "INR", branches: [] };
    vi.mocked(getPortalBusiness).mockResolvedValue(offer);
    const res = await GET(
      new Request("http://glow.localhost/api/public/booking", { headers: SITE }),
      undefined,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: offer });
    expect(getPortalBusiness).toHaveBeenCalledWith(
      "t-1",
      expect.objectContaining({ ip: "203.0.113.7" }),
    );
  });

  it("is 404 when the business takes no online bookings", async () => {
    vi.mocked(getPortalBusiness).mockResolvedValue(null);
    const res = await GET(
      new Request("http://glow.localhost/api/public/booking", { headers: SITE }),
      undefined,
    );
    expect(res.status).toBe(404);
  });
});

describe("POST /api/public/booking", () => {
  it("books for the resolved business: 201", async () => {
    const booking = {
      id: "a-1",
      status: "booked",
      startAt: "s",
      endAt: "e",
      localStart: "l",
      staffName: "Asha",
      deposit: null,
      checkout: null,
    };
    vi.mocked(bookOnline).mockResolvedValue(booking);
    const res = await post(SITE);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ data: booking });
    expect(bookOnline).toHaveBeenCalledWith(
      "t-1",
      expect.objectContaining({ phone: "+919800000001", name: "Ravi" }),
      expect.objectContaining({ ip: "203.0.113.7" }),
    );
  });

  it("is 404 off-site and 422 for a bad request, booking nothing", async () => {
    expect((await post({})).status).toBe(404);
    expect((await post(SITE, { ...BODY, phone: "1" })).status).toBe(422);
    expect(bookOnline).not.toHaveBeenCalled();
  });

  it("says when to try again when rate limited", async () => {
    vi.mocked(bookOnline).mockRejectedValue(
      new AppError("RATE_LIMITED", { details: { retryAfterSeconds: 120 } }),
    );
    const res = await post(SITE);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("120");
  });
});
