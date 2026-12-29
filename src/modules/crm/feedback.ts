/**
 * Customer feedback (FR-CRM-09, Task 11.7): after a completed visit the
 * customer is asked for a rating from 1 to 5 and a comment, on a page of the
 * business's site. Client-safe. The database checks every rule again.
 */
import { z } from "zod";

export const FEEDBACK_COMMENT_MAX_LENGTH = 1000;
export const FEEDBACK_PAGE_SIZE = 25;
export const FEEDBACK_DELAY_MAX_HOURS = 72;
export const FEEDBACK_RATINGS = [1, 2, 3, 4, 5] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];

export const FEEDBACK_RATING_LABEL: Record<FeedbackRating, string> = {
  1: "Poor",
  2: "Not great",
  3: "OK",
  4: "Good",
  5: "Excellent",
};

/** "★★★★☆" for 4. */
export const stars = (rating: number) =>
  "★".repeat(Math.max(0, Math.min(5, rating))) + "☆".repeat(5 - Math.max(0, Math.min(5, rating)));

export interface FeedbackSettings {
  enabled: boolean;
  /** How long after the visit the request goes out. */
  delayHours: number;
}

export interface Feedback {
  id: string;
  customerId: string;
  customerName: string;
  rating: FeedbackRating;
  comment: string | null;
  submittedAt: string;
  /** The visit it is about. */
  visitAt: string;
  services: string | null;
  branchName: string;
}

export interface FeedbackSummary {
  /** Requests gone out. */
  asked: number;
  answered: number;
  /** One decimal; null with no answers. */
  average: number | null;
  /** How many 1s, 2s, 3s, 4s and 5s. */
  ratings: [number, number, number, number, number];
}

export interface FeedbackPage {
  items: Feedback[];
  total: number;
  summary: FeedbackSummary;
  page: number;
  pageSize: number;
}

/** A request as the customer's link shows it. */
export interface FeedbackRequest {
  businessName: string;
  branchName: string;
  /** "Monday, 28 December 2026", the branch's day. */
  date: string;
  services: string | null;
  rating: FeedbackRating | null;
  comment: string | null;
  submittedAt: string | null;
  expiresAt: string;
  /** The answer can still be given or changed. */
  open: boolean;
}

/** PUT /api/v1/feedback/settings */
export const feedbackSettingsSchema = z
  .object({
    enabled: z.boolean({ error: "Choose on or off." }).optional(),
    delayHours: z
      .number({ error: "Use a number of hours." })
      .int({ error: "Use whole hours." })
      .min(0, { error: `Choose 0 to ${FEEDBACK_DELAY_MAX_HOURS} hours.` })
      .max(FEEDBACK_DELAY_MAX_HOURS, { error: `Choose 0 to ${FEEDBACK_DELAY_MAX_HOURS} hours.` })
      .optional(),
  })
  .strict()
  .refine((v) => v.enabled !== undefined || v.delayHours !== undefined, {
    error: "Send at least one change.",
  });
export type FeedbackSettingsInput = z.infer<typeof feedbackSettingsSchema>;

/** GET /api/v1/feedback */
export const listFeedbackQuerySchema = z.object({
  customerId: z.uuid({ error: "Use a customer's id." }).optional(),
  rating: z.coerce
    .number({ error: "Use a number." })
    .int({ error: "Choose 1 to 5." })
    .min(1, { error: "Choose 1 to 5." })
    .max(5, { error: "Choose 1 to 5." })
    .optional(),
  page: z.coerce
    .number({ error: "Use a number." })
    .int({ error: "Use a whole number." })
    .min(1, { error: "Pages start at 1." })
    .default(1),
  pageSize: z.coerce
    .number({ error: "Use a number." })
    .int({ error: "Use a whole number." })
    .min(1, { error: "Ask for 1 to 100." })
    .max(100, { error: "Ask for 1 to 100." })
    .default(FEEDBACK_PAGE_SIZE),
});
export type ListFeedbackQuery = z.infer<typeof listFeedbackQuerySchema>;

/** POST /api/public/feedback/{token}: the customer's answer. */
export const submitFeedbackSchema = z
  .object({
    rating: z
      .number({ error: "Choose 1 to 5 stars." })
      .int({ error: "Choose 1 to 5 stars." })
      .min(1, { error: "Choose 1 to 5 stars." })
      .max(5, { error: "Choose 1 to 5 stars." }),
    comment: z
      .string({ error: "Write the comment as text." })
      .trim()
      .max(FEEDBACK_COMMENT_MAX_LENGTH, {
        error: `Use up to ${FEEDBACK_COMMENT_MAX_LENGTH} characters.`,
      })
      .optional(),
  })
  .strict();
export type SubmitFeedbackInput = z.infer<typeof submitFeedbackSchema>;

/** A token from a link: 32 characters of base64url. */
export const feedbackTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{32}$/, { error: "This feedback link isn't right." });
