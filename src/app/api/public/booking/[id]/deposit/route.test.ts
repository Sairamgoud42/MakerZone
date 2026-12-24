import { beforeEach, describe, expect, it, vi } from "vitest";

import { checkDeposit } from "@/modules/appointments/server";

import { POST } from "./route";

vi.mock("@/modules/appointments/server", () => ({ checkDeposit: vi.fn() }));

const ID = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const SITE = { "x-mz-site-tenant-id": "t-1", "x-forwarded-for": "203.0.113.7" };

const post = (id: string, headers: Record<string, string> = SITE) =>
  POST(
    new Request(`http://glow.localhost/api/public/booking/${id}/deposit`, {
      method: "POST",
      headers,
    }),
    {
      params: Promise.resolve({ id }),
    },
  );

beforeEach(() => vi.mocked(checkDeposit).mockReset());

describe("POST /api/public/booking/{id}/deposit", () => {
  it("asks about the deposit for the resolved business", async () => {
    const booking = { id: ID, status: "booked", deposit: { status: "paid" }, checkout: null };
    vi.mocked(checkDeposit).mockResolvedValue(booking as never);
    const res = await post(ID);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: booking });
    expect(checkDeposit).toHaveBeenCalledWith(
      "t-1",
      ID,
      expect.objectContaining({ ip: "203.0.113.7" }),
    );
  });

  it("is 404 away from a business's own host, and for a malformed id", async () => {
    expect((await post(ID, {})).status).toBe(404);
    expect((await post("not-a-uuid")).status).toBeGreaterThanOrEqual(400);
    expect(checkDeposit).not.toHaveBeenCalled();
  });
});
