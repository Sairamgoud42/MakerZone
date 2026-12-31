import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleSendEmailHook } from "@/modules/auth/server";

import { POST } from "./route";

vi.mock("@/modules/auth/server", () => ({ handleSendEmailHook: vi.fn() }));

const BODY = '{"user":{"id":"u-1"},"email_data":{"email_action_type":"recovery"}}';
const post = (body: string = BODY) =>
  POST(
    new Request("http://app.localhost/api/hooks/auth/send-email", {
      method: "POST",
      headers: { "content-type": "application/json", "webhook-id": "msg_1" },
      body,
    }),
    undefined,
  );

beforeEach(() => {
  vi.mocked(handleSendEmailHook).mockReset();
});

describe("POST /api/hooks/auth/send-email", () => {
  it("passes the raw body and headers on, and answers {} when sent", async () => {
    vi.mocked(handleSendEmailHook).mockResolvedValue({ ok: true, sent: 1, branded: false });
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({});
    const [body, headers] = vi.mocked(handleSendEmailHook).mock.calls[0]!;
    expect(body).toBe(BODY);
    expect(headers.get("webhook-id")).toBe("msg_1");
  });

  it("answers failures the way Supabase reads them", async () => {
    vi.mocked(handleSendEmailHook).mockResolvedValue({
      ok: false,
      status: 401,
      message: "The hook signature is not valid.",
    });
    const res = await post();
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({
      error: { http_code: 401, message: "The hook signature is not valid." },
    });
  });

  it("refuses a body over 64 KB without reading it", async () => {
    const res = await post("x".repeat(64 * 1024 + 1));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { http_code: 400 } });
    expect(handleSendEmailHook).not.toHaveBeenCalled();
  });

  it("is not found without the hook's secret", async () => {
    vi.mocked(handleSendEmailHook).mockResolvedValue(null);
    expect((await post()).status).toBe(404);
  });
});
