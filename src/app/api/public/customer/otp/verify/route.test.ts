import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/errors";
import { customerFromSession, verifyCustomerCode } from "@/modules/appointments/server";

import { POST } from "./route";

vi.mock("@/modules/appointments/server", async (original) => ({
  ...(await original<typeof import("@/modules/appointments/server")>()),
  verifyCustomerCode: vi.fn(),
  customerFromSession: vi.fn(),
}));

const TOKEN = "b".repeat(64);
const post = (headers: Record<string, string>, body: unknown) =>
  POST(
    new Request("https://glow.example.com/api/public/customer/otp/verify", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    undefined,
  );
const SITE = { "x-mz-site-tenant-id": "t-1", "x-forwarded-for": "203.0.113.7" };

beforeEach(() => {
  vi.mocked(verifyCustomerCode).mockReset();
  vi.mocked(customerFromSession).mockReset();
});

describe("POST /api/public/customer/otp/verify", () => {
  it("is 404 away from a business's own host", async () => {
    const res = await post({}, { phone: "9800000001", code: "123456" });
    expect(res.status).toBe(404);
    expect(verifyCustomerCode).not.toHaveBeenCalled();
  });

  it("signs the customer in with a cookie on this host", async () => {
    const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
    vi.mocked(verifyCustomerCode).mockResolvedValue({ token: TOKEN, expiresAt });
    vi.mocked(customerFromSession).mockResolvedValue({
      customerId: "c-1",
      name: "Kiran",
      phone: "+919800000001",
      email: null,
    });
    const res = await post(SITE, { phone: "98000 00001", code: "123456" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { name: "Kiran" } });
    expect(verifyCustomerCode).toHaveBeenCalledWith(
      "t-1",
      { phone: "+919800000001", code: "123456" },
      { ip: "203.0.113.7", userAgent: undefined },
    );
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`mz_customer=${TOKEN}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Secure");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("sets no cookie for a wrong code", async () => {
    vi.mocked(verifyCustomerCode).mockRejectedValue(
      new AppError("VALIDATION_FAILED", { message: "That code isn't right, or it has expired." }),
    );
    const res = await post(SITE, { phone: "9800000001", code: "000000" });
    expect(res.status).toBe(422);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
