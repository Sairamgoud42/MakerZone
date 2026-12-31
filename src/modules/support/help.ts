/**
 * The help centre (Task 12.3): categories, Markdown articles and FAQs that
 * MakerZone writes for every business. Client-safe: schemas, labels and
 * types. The database checks the same rules again.
 */
import { z } from "zod";

export const HELP_STATUSES = ["draft", "published"] as const;
export type HelpStatus = (typeof HELP_STATUSES)[number];
export const HELP_STATUS_LABEL: Record<HelpStatus, string> = {
  draft: "Draft",
  published: "Published",
};

/** An article's or category's address: lowercase words joined by hyphens. */
export const HELP_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A topic key a page of the app asks help for, e.g. appointments or settings.users. */
export const HELP_TOPIC = /^[a-z][a-z0-9_.-]{1,39}$/;
export const HELP_TOPICS_MAX = 10;
export const HELP_ARTICLE_BODY_MAX_LENGTH = 50_000;
export const FAQ_ANSWER_MAX_LENGTH = 5_000;

/**
 * Topics the app links to (HelpLink). Articles and questions tagged with one
 * show on that page's help.
 */
export const HELP_TOPIC_HINTS = [
  "onboarding",
  "settings",
  "settings.users",
  "settings.roles",
  "settings.domains",
  "settings.data",
  "appointments",
  "calendar",
  "booking",
  "customers",
  "invoices",
  "billing",
  "subscription",
  "security",
  "support",
] as const;
export type HelpTopic = (typeof HELP_TOPIC_HINTS)[number];

export interface HelpCategory {
  slug: string;
  name: string;
  description: string | null;
  articleCount: number;
}

export interface HelpArticleSummary {
  slug: string;
  title: string;
  summary: string | null;
  category: { slug: string; name: string };
  topics: string[];
  publishedAt: string | null;
  updatedAt: string;
}

export interface HelpArticle extends HelpArticleSummary {
  /** Markdown. */
  body: string;
  /** Others from its category. */
  related: { slug: string; title: string }[];
}

export interface HelpFaq {
  id: string;
  question: string;
  /** Markdown. */
  answer: string;
  category: { slug: string; name: string } | null;
  topics: string[];
  updatedAt: string;
}

export interface AdminHelpCategory {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  sort: number;
  articleCount: number;
  faqCount: number;
  updatedAt: string;
}

export interface AdminHelpArticleSummary extends HelpArticleSummary {
  id: string;
  categoryId: string;
  status: HelpStatus;
  sort: number;
}

export interface AdminHelpArticle extends AdminHelpArticleSummary {
  body: string;
}

export interface AdminHelpFaq extends HelpFaq {
  categoryId: string | null;
  status: HelpStatus;
  sort: number;
}

export interface AdminHelp {
  categories: AdminHelpCategory[];
  articles: AdminHelpArticleSummary[];
  faqs: AdminHelpFaq[];
}

/** An address from a title: "Book an appointment" → book-an-appointment. */
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

/** "appointments, Booking " → ["appointments", "booking"]: for a text field of topics. */
export function parseTopics(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[,\s]+/)
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

const slug = z
  .string({ error: "Give it an address." })
  .trim()
  .min(2, { error: "Use 2 to 80 characters." })
  .max(80, { error: "Use 2 to 80 characters." })
  .regex(HELP_SLUG, { error: "Use lowercase letters, digits and single hyphens." });
const topic = z
  .string()
  .trim()
  .toLowerCase()
  .regex(HELP_TOPIC, { error: "Use lowercase keys such as appointments or settings.users." });
const topics = z
  .array(topic, { error: "Give a list of topics." })
  .max(HELP_TOPICS_MAX, { error: `Use at most ${HELP_TOPICS_MAX} topics.` })
  .transform((list) => [...new Set(list)].sort())
  .default([]);
const sort = z.coerce
  .number({ error: "Use a whole number from 0 to 10000." })
  .int({ error: "Use a whole number from 0 to 10000." })
  .min(0, { error: "Use a whole number from 0 to 10000." })
  .max(10_000, { error: "Use a whole number from 0 to 10000." })
  .default(0);
const status = z.enum(HELP_STATUSES, { error: "Choose draft or published." }).default("draft");
const optionalText = (max: number) =>
  z.preprocess(
    blankToNull,
    z
      .string({ error: "Write it as text." })
      .trim()
      .max(max, { error: `Use up to ${max} characters.` })
      .nullable()
      .optional(),
  );

/** GET /api/v1/help/articles and /api/v1/help/faqs */
export const helpListQuerySchema = z.object({
  q: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .min(2, { error: "Search with 2 to 100 characters." })
      .max(100, { error: "Search with 2 to 100 characters." })
      .optional(),
  ),
  category: z.preprocess(blankToUndefined, slug.optional()),
  topic: z.preprocess(blankToUndefined, topic.optional()),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type HelpListQuery = z.infer<typeof helpListQuerySchema>;

/** POST /api/v1/admin/help/categories, PUT …/{id} */
export const helpCategoryInputSchema = z
  .object({
    slug,
    name: z
      .string({ error: "Give it a name." })
      .trim()
      .min(2, { error: "Use 2 to 80 characters." })
      .max(80, { error: "Use 2 to 80 characters." }),
    description: optionalText(300),
    sort,
  })
  .strict();
export type HelpCategoryInput = z.infer<typeof helpCategoryInputSchema>;

/** POST /api/v1/admin/help/articles, PUT …/{id} */
export const helpArticleInputSchema = z
  .object({
    categoryId: z.uuid({ error: "Choose a category." }),
    slug,
    title: z
      .string({ error: "Give it a title." })
      .trim()
      .min(3, { error: "Use 3 to 150 characters." })
      .max(150, { error: "Use 3 to 150 characters." }),
    summary: optionalText(300),
    body: z
      .string({ error: "Write the article." })
      .trim()
      .min(1, { error: "Write the article." })
      .max(HELP_ARTICLE_BODY_MAX_LENGTH, {
        error: `Use up to ${HELP_ARTICLE_BODY_MAX_LENGTH.toLocaleString("en-IN")} characters.`,
      }),
    status,
    topics,
    sort,
  })
  .strict();
export type HelpArticleInput = z.infer<typeof helpArticleInputSchema>;

/** POST /api/v1/admin/help/faqs, PUT …/{id} */
export const faqInputSchema = z
  .object({
    categoryId: z.preprocess(
      blankToNull,
      z.uuid({ error: "Choose a category." }).nullable().default(null),
    ),
    question: z
      .string({ error: "Write the question." })
      .trim()
      .min(5, { error: "Use 5 to 300 characters." })
      .max(300, { error: "Use 5 to 300 characters." }),
    answer: z
      .string({ error: "Write the answer." })
      .trim()
      .min(1, { error: "Write the answer." })
      .max(FAQ_ANSWER_MAX_LENGTH, {
        error: `Use up to ${FAQ_ANSWER_MAX_LENGTH.toLocaleString("en-IN")} characters.`,
      }),
    status,
    topics,
    sort,
  })
  .strict();
export type FaqInput = z.infer<typeof faqInputSchema>;
