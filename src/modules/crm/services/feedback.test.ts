import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { takeRateLimits } from "@/services/rate-limit";
import type { Database } from "@/types/database";

import {
  feedbackSettingsSchema,
  feedbackTokenSchema,
  listFeedbackQuerySchema,
  stars,
  submitFeedbackSchema,
} from "../feedback";
import {
  getFeedbackRequest,
  getFeedbackSettings,
  listFeedback,
  setFeedbackSettings,
  submitFeedback,
} from "./feedback";

const adminRpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc: adminRpc }) }));
vi.mock("@/services/rate-limit", () => ({ takeRateLimits: vi.fn() }));

const client = (reply: { data?: unknown; error?: unknown }) => {
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    void fn;
    void args;
    return { data: reply.data ?? null, error: reply.error ?? null };
  });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const T = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const C = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";
const TOKEN = "Xy7Qp2Lm9Rt4Vb6Nc8Kd1Hf3Gj5Sw0Za";

beforeEach(() => {
  adminRpc.mockReset();
  vi.mocked(takeRateLimits).mockReset();
});

describe("schemas", () => {
  it("turns asking on or off, 0 to 72 hours after the visit", () => {
    expect(feedbackSettingsSchema.parse({ enabled: true, delayHours: 2 })).toEqual({
      enabled: true,
      delayHours: 2,
    });
    expect(feedbackSettingsSchema.safeParse({}).success).toBe(false);
    expect(feedbackSettingsSchema.safeParse({ delayHours: 73 }).error?.issues[0].message).toBe(
      "Choose 0 to 72 hours.",
    );
    expect(feedbackSettingsSchema.safeParse({ delayHours: 1.5 }).success).toBe(false);
    expect(feedbackSettingsSchema.safeParse({ enabled: true, channel: "sms" }).success).toBe(false);
  });

  it("takes 1 to 5 stars and a comment of up to 1000 characters", () => {
    expect(submitFeedbackSchema.parse({ rating: 5, comment: "  Lovely " })).toEqual({
      rating: 5,
      comment: "Lovely",
    });
    const issues = (value: unknown) =>
      submitFeedbackSchema.safeParse(value).error?.issues.map((i) => i.message);
    expect(issues({ rating: 0 })).toEqual(["Choose 1 to 5 stars."]);
    expect(issues({})).toEqual(["Choose 1 to 5 stars."]);
    expect(issues({ rating: 3, comment: "x".repeat(1001) })).toEqual([
      "Use up to 1000 characters.",
    ]);
  });

  it("knows a token from a link, and pages the answers", () => {
    expect(feedbackTokenSchema.safeParse(TOKEN).success).toBe(true);
    expect(feedbackTokenSchema.safeParse("short").success).toBe(false);
    expect(feedbackTokenSchema.safeParse(`${TOKEN.slice(1)}=`).success).toBe(false);
    expect(listFeedbackQuerySchema.parse({ rating: "4" })).toEqual({
      rating: 4,
      page: 1,
      pageSize: 25,
    });
    expect(listFeedbackQuerySchema.safeParse({ rating: "6" }).success).toBe(false);
  });

  it("draws a rating as stars", () => {
    expect(stars(4)).toBe("★★★★☆");
    expect(stars(1)).toBe("★☆☆☆☆");
  });
});

describe("for the team", () => {
  it("reads and changes the settings", async () => {
    const read = client({ data: { enabled: false, delay_hours: 2 } });
    await expect(getFeedbackSettings(read.client, T)).resolves.toEqual({
      enabled: false,
      delayHours: 2,
    });
    const write = client({ data: { enabled: true, delay_hours: 2 } });
    await expect(setFeedbackSettings(write.client, T, { enabled: true })).resolves.toEqual({
      enabled: true,
      delayHours: 2,
    });
    expect(write.rpc).toHaveBeenCalledWith("set_feedback_settings", {
      p_tenant_id: T,
      p_settings: { enabled: true },
    });
  });

  it("lists a page of answers", async () => {
    const { client: c, rpc } = client({
      data: {
        items: [
          {
            id: "f-1",
            customer_id: C,
            customer_name: "Priya",
            rating: 5,
            comment: "Lovely",
            submitted_at: "2026-12-28T10:00:00+00:00",
            visit_at: "2026-12-28T05:00:00+00:00",
            services: "Cut, Colour",
            branch_name: "Indiranagar",
          },
        ],
        total: 26,
        summary: { asked: 40, answered: 26, average: 4.6, ratings: [1, 0, 2, 5, 18] },
      },
    });
    const page = await listFeedback(c, T, { customerId: C, rating: 5, page: 2, pageSize: 25 });
    expect(rpc).toHaveBeenCalledWith("list_feedback", {
      p_tenant_id: T,
      p_customer_id: C,
      p_rating: 5,
      p_limit: 25,
      p_offset: 25,
    });
    expect(page).toMatchObject({
      total: 26,
      page: 2,
      summary: { average: 4.6, ratings: [1, 0, 2, 5, 18] },
      items: [{ customerName: "Priya", rating: 5, visitAt: "2026-12-28T05:00:00+00:00" }],
    });
  });

  it("treats an unexpected reply as an internal error", async () => {
    const { client: c } = client({ data: { items: [], total: 0 } });
    await expect(listFeedback(c, T)).rejects.toMatchObject({ code: "INTERNAL" });
  });
});

describe("on the site", () => {
  const request = {
    business_name: "Glow",
    branch_name: "Indiranagar",
    date: "Monday, 28 December 2026",
    services: "Cut",
    rating: null,
    comment: null,
    submitted_at: null,
    expires_at: "2027-01-27T08:00:00+00:00",
    open: true,
  };

  it("reads the request behind a link, within the rate limit", async () => {
    adminRpc.mockResolvedValue({ data: request, error: null });
    await expect(getFeedbackRequest(T, TOKEN, { ip: "203.0.113.9" })).resolves.toEqual({
      businessName: "Glow",
      branchName: "Indiranagar",
      date: "Monday, 28 December 2026",
      services: "Cut",
      rating: null,
      comment: null,
      submittedAt: null,
      expiresAt: "2027-01-27T08:00:00+00:00",
      open: true,
    });
    expect(adminRpc).toHaveBeenCalledWith("feedback_request", { p_tenant_id: T, p_token: TOKEN });
    expect(takeRateLimits).toHaveBeenCalledWith([
      { bucket: "feedback.open.ip", key: `${T}:203.0.113.9`, windowSeconds: 600, max: 120 },
    ]);
  });

  it("says plainly when a link finds nothing", async () => {
    adminRpc.mockResolvedValue({
      data: null,
      error: { code: "P0002", message: "feedback link not found" },
    });
    await expect(getFeedbackRequest(T, TOKEN)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "This feedback link isn't right, or the visit is no longer on record.",
    });
    expect(takeRateLimits).toHaveBeenCalledWith([]);
  });

  it("sends the answer, and refuses it once the link has expired", async () => {
    adminRpc.mockResolvedValueOnce({ data: null, error: null });
    await submitFeedback(T, TOKEN, { rating: 4, comment: "Great" });
    expect(adminRpc).toHaveBeenCalledWith("submit_feedback", {
      p_tenant_id: T,
      p_token: TOKEN,
      p_feedback: { rating: 4, comment: "Great" },
    });
    adminRpc.mockResolvedValueOnce({
      data: null,
      error: { code: "MZ028", message: "this link has expired" },
    });
    await expect(submitFeedback(T, TOKEN, { rating: 4 })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This link has expired.",
    });
    expect(adminRpc).toHaveBeenLastCalledWith("submit_feedback", {
      p_tenant_id: T,
      p_token: TOKEN,
      p_feedback: { rating: 4 },
    });
  });
});
