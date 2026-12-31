import { beforeEach, describe, expect, it, vi } from "vitest";

import { getConsentPreferences, setConsentPreferences } from "@/modules/privacy/server";

import { GET, PUT } from "./route";

vi.mock("@/modules/privacy/server", () => ({
  getConsentPreferences: vi.fn(),
  setConsentPreferences: vi.fn(),
}));

const TOKEN = "Xy7Qp2Lm9Rt4Vb6Nc8Kd1Hf3Gj5Sw0Za";
const SITE = { "x-mz-site-tenant-id": "t-1", "x-forwarded-for": "203.0.113.7" };
const PREFERENCES = { businessName: "Glow", customerName: "Meena", marketing: true, channels: [] };

const request = (method: string, body?: unknown, headers: Record<string, string> = SITE) =>
  new Request(`http://glow.localhost/api/public/consent/${TOKEN}`, {
    method,
    headers: body === undefined ? headers : { ...headers, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const context = { params: Promise.resolve({ token: TOKEN }) };

beforeEach(() => {
  vi.mocked(getConsentPreferences).mockReset();
  vi.mocked(setConsentPreferences).mockReset();
});

describe("/api/public/consent/{token}", () => {
  it("shows the customer's choices for the resolved business", async () => {
    vi.mocked(getConsentPreferences).mockResolvedValue(PREFERENCES as never);
    const res = await GET(request("GET"), context);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: PREFERENCES });
    expect(getConsentPreferences).toHaveBeenCalledWith(
      "t-1",
      TOKEN,
      expect.objectContaining({ ip: "203.0.113.7" }),
    );
  });

  it("changes what the customer chose", async () => {
    vi.mocked(setConsentPreferences).mockResolvedValue({
      ...PREFERENCES,
      marketing: false,
    } as never);
    const res = await PUT(request("PUT", { marketing: false, whatsapp: true }), context);
    expect(res.status).toBe(200);
    expect(setConsentPreferences).toHaveBeenCalledWith(
      "t-1",
      TOKEN,
      { marketing: false, whatsapp: true },
      expect.objectContaining({ ip: "203.0.113.7" }),
    );
  });

  it("refuses nothing to change and unknown choices", async () => {
    expect((await PUT(request("PUT", {}), context)).status).toBe(422);
    expect((await PUT(request("PUT", { push: true }), context)).status).toBe(422);
    expect(setConsentPreferences).not.toHaveBeenCalled();
  });

  it("is 404 away from a business's own host", async () => {
    expect((await GET(request("GET", undefined, {}), context)).status).toBe(404);
    expect(getConsentPreferences).not.toHaveBeenCalled();
  });
});
