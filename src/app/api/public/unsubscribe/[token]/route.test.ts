import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/errors";
import { setConsentPreferences } from "@/modules/privacy/server";

import { GET, POST } from "./route";

vi.mock("@/modules/privacy/server", () => ({ setConsentPreferences: vi.fn() }));

const TOKEN = "Xy7Qp2Lm9Rt4Vb6Nc8Kd1Hf3Gj5Sw0Za";
const SITE = { "x-mz-site-tenant-id": "t-1", "x-forwarded-for": "203.0.113.7" };

const call = (
  handler: typeof GET | typeof POST,
  method: string,
  token = TOKEN,
  headers: Record<string, string> = SITE,
  body?: string,
) =>
  handler(
    new Request(`http://glow.localhost/api/public/unsubscribe/${token}`, {
      method,
      headers,
      body,
    }),
    { params: Promise.resolve({ token }) },
  );

beforeEach(() => {
  vi.mocked(setConsentPreferences).mockReset();
});

describe("/api/public/unsubscribe/{token}", () => {
  it("unsubscribes in one click, whatever the mail app posts", async () => {
    vi.mocked(setConsentPreferences).mockResolvedValue({} as never);
    const res = await call(POST, "POST", TOKEN, SITE, "List-Unsubscribe=One-Click");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("Unsubscribed.");
    expect(setConsentPreferences).toHaveBeenCalledWith(
      "t-1",
      TOKEN,
      { marketing: false },
      expect.objectContaining({ ip: "203.0.113.7" }),
    );
  });

  it("sends a visit to the page where the customer chooses, changing nothing", async () => {
    const res = await call(GET, "GET");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/unsubscribe/${TOKEN}`);
    expect(setConsentPreferences).not.toHaveBeenCalled();
  });

  it("is 404 away from a business's own host, and for an unknown link", async () => {
    expect((await call(POST, "POST", TOKEN, {})).status).toBe(404);
    expect((await call(GET, "GET", TOKEN, {})).status).toBe(404);
    expect((await call(POST, "POST", "short")).status).toBeGreaterThanOrEqual(400);
    expect(setConsentPreferences).not.toHaveBeenCalled();

    vi.mocked(setConsentPreferences).mockImplementation(async () => {
      throw new AppError("NOT_FOUND", { message: "This link isn't right, or it has expired." });
    });
    expect((await call(POST, "POST")).status).toBe(404);
  });
});
