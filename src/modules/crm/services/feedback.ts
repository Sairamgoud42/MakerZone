/**
 * Customer feedback (Task 11.7).
 *
 * For the team: get_feedback_settings (crm.note.view), set_feedback_settings
 * (crm.note.update) and list_feedback (core.customer.view and crm.note.view),
 * with the caller's client.
 *
 * For the site: feedback_request and submit_feedback, with the service role:
 * the customer has no account, the token in their link is the key. The
 * business is the one the proxy resolved from the host. Rate limits (fixed
 * windows; an IP address counts per business): opening a link 120 per IP per
 * 10 minutes, answering 30.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { takeRateLimits, type RateLimit } from "@/services/rate-limit";
import type { Database } from "@/types/database";

import type {
  FeedbackPage,
  FeedbackRating,
  FeedbackRequest,
  FeedbackSettings,
  FeedbackSettingsInput,
  ListFeedbackQuery,
  SubmitFeedbackInput,
} from "../feedback";
import { crmError, sentence } from "./errors";

type Client = SupabaseClient<Database>;

const unexpected = (what: string, cause: unknown) =>
  new AppError("INTERNAL", { cause: new Error(`${what} returned an unexpected shape`, { cause }) });

const NOT_FOUND = "This feedback link isn't right, or the visit is no longer on record.";

const feedbackError = (error: Parameters<typeof crmError>[0]) =>
  error.code === "P0002" && /feedback link/.test(error.message)
    ? new AppError("NOT_FOUND", { message: NOT_FOUND, cause: error })
    : error.code === "MZ028"
      ? new AppError("CONFLICT", { message: sentence(error.message), cause: error })
      : crmError(error);

const rating = z.number().int().min(1).max(5);

const settingsSchema = z.object({ enabled: z.boolean(), delay_hours: z.number() });

const pageSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      customer_id: z.string(),
      customer_name: z.string(),
      rating,
      comment: z.string().nullable(),
      submitted_at: z.string(),
      visit_at: z.string(),
      services: z.string().nullable(),
      branch_name: z.string(),
    }),
  ),
  total: z.number(),
  summary: z.object({
    asked: z.number(),
    answered: z.number(),
    average: z.number().nullable(),
    ratings: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]),
  }),
});

const requestSchema = z.object({
  business_name: z.string(),
  branch_name: z.string(),
  date: z.string(),
  services: z.string().nullable(),
  rating: rating.nullable(),
  comment: z.string().nullable(),
  submitted_at: z.string().nullable(),
  expires_at: z.string(),
  open: z.boolean(),
});

const toSettings = (data: unknown, what: string): FeedbackSettings => {
  const parsed = settingsSchema.safeParse(data);
  if (!parsed.success) throw unexpected(what, parsed.error);
  return { enabled: parsed.data.enabled, delayHours: parsed.data.delay_hours };
};

export async function getFeedbackSettings(
  client: Client,
  tenantId: string,
): Promise<FeedbackSettings> {
  const { data, error } = await client.rpc("get_feedback_settings", { p_tenant_id: tenantId });
  if (error) throw crmError(error);
  return toSettings(data, "get_feedback_settings");
}

export async function setFeedbackSettings(
  client: Client,
  tenantId: string,
  input: FeedbackSettingsInput,
): Promise<FeedbackSettings> {
  const { data, error } = await client.rpc("set_feedback_settings", {
    p_tenant_id: tenantId,
    p_settings: {
      ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
      ...(input.delayHours === undefined ? {} : { delay_hours: input.delayHours }),
    },
  });
  if (error) throw crmError(error);
  return toSettings(data, "set_feedback_settings");
}

/** Answers latest first, a page at a time, with a summary of every rating. */
export async function listFeedback(
  client: Client,
  tenantId: string,
  query: Partial<ListFeedbackQuery> = {},
): Promise<FeedbackPage> {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? 25;
  const { data, error } = await client.rpc("list_feedback", {
    p_tenant_id: tenantId,
    p_customer_id: query.customerId,
    p_rating: query.rating,
    p_limit: pageSize,
    p_offset: (page - 1) * pageSize,
  });
  if (error) throw crmError(error);
  const parsed = pageSchema.safeParse(data);
  if (!parsed.success) throw unexpected("list_feedback", parsed.error);
  return {
    items: parsed.data.items.map((i) => ({
      id: i.id,
      customerId: i.customer_id,
      customerName: i.customer_name,
      rating: i.rating as FeedbackRating,
      comment: i.comment,
      submittedAt: i.submitted_at,
      visitAt: i.visit_at,
      services: i.services,
      branchName: i.branch_name,
    })),
    total: parsed.data.total,
    summary: parsed.data.summary,
    page,
    pageSize,
  };
}

// ── On the site ─────────────────────────────────────────────────────────────

export interface FeedbackCaller {
  ip?: string;
}

const ipLimit = (
  bucket: string,
  tenantId: string,
  caller: FeedbackCaller,
  max: number,
): RateLimit[] =>
  caller.ip ? [{ bucket, key: `${tenantId}:${caller.ip}`, windowSeconds: 600, max }] : [];

/** The request behind a link of this business; NOT_FOUND for any other. */
export async function getFeedbackRequest(
  tenantId: string,
  token: string,
  caller: FeedbackCaller = {},
): Promise<FeedbackRequest> {
  await takeRateLimits(ipLimit("feedback.open.ip", tenantId, caller, 120));
  const { data, error } = await getSupabaseAdminClient().rpc("feedback_request", {
    p_tenant_id: tenantId,
    p_token: token,
  });
  if (error) throw feedbackError(error);
  const parsed = requestSchema.safeParse(data);
  if (!parsed.success) throw unexpected("feedback_request", parsed.error);
  const r = parsed.data;
  return {
    businessName: r.business_name,
    branchName: r.branch_name,
    date: r.date,
    services: r.services,
    rating: r.rating as FeedbackRating | null,
    comment: r.comment,
    submittedAt: r.submitted_at,
    expiresAt: r.expires_at,
    open: r.open,
  };
}

/** The customer's answer; CONFLICT once the link has expired. */
export async function submitFeedback(
  tenantId: string,
  token: string,
  input: SubmitFeedbackInput,
  caller: FeedbackCaller = {},
): Promise<void> {
  await takeRateLimits(ipLimit("feedback.answer.ip", tenantId, caller, 30));
  const { error } = await getSupabaseAdminClient().rpc("submit_feedback", {
    p_tenant_id: tenantId,
    p_token: token,
    p_feedback: { rating: input.rating, ...(input.comment ? { comment: input.comment } : {}) },
  });
  if (error) throw feedbackError(error);
}
