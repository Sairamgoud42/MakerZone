/** What the help centre functions return → the module's types (Task 12.3). */
import "server-only";

import { z } from "zod";

import {
  HELP_STATUSES,
  type AdminHelp,
  type AdminHelpArticle,
  type AdminHelpArticleSummary,
  type AdminHelpFaq,
  type HelpArticle,
  type HelpArticleSummary,
  type HelpCategory,
  type HelpFaq,
} from "../help";

const ref = z.object({ slug: z.string(), name: z.string() });

const articleFields = {
  slug: z.string(),
  title: z.string(),
  summary: z.string().nullable(),
  category: ref,
  topics: z.array(z.string()),
  published_at: z.string().nullable(),
  updated_at: z.string(),
};
const adminArticleFields = {
  id: z.string(),
  category_id: z.string(),
  status: z.enum(HELP_STATUSES),
  sort: z.number(),
};
const faqFields = {
  id: z.string(),
  question: z.string(),
  answer: z.string(),
  category: ref.nullable(),
  topics: z.array(z.string()),
  updated_at: z.string(),
};
const adminFaqFields = {
  category_id: z.string().nullable(),
  status: z.enum(HELP_STATUSES),
  sort: z.number(),
};

type Article = z.infer<z.ZodObject<typeof articleFields>>;
type AdminArticle = z.infer<z.ZodObject<typeof adminArticleFields>>;
type Faq = z.infer<z.ZodObject<typeof faqFields>>;
type AdminFaq = z.infer<z.ZodObject<typeof adminFaqFields>>;

const toArticle = (a: Article): HelpArticleSummary => ({
  slug: a.slug,
  title: a.title,
  summary: a.summary,
  category: a.category,
  topics: a.topics,
  publishedAt: a.published_at,
  updatedAt: a.updated_at,
});
const toAdminArticle = (a: Article & AdminArticle): AdminHelpArticleSummary => ({
  ...toArticle(a),
  id: a.id,
  categoryId: a.category_id,
  status: a.status,
  sort: a.sort,
});
const toFaq = (f: Faq): HelpFaq => ({
  id: f.id,
  question: f.question,
  answer: f.answer,
  category: f.category,
  topics: f.topics,
  updatedAt: f.updated_at,
});

export const helpCategoriesSchema = z.array(
  z
    .object({
      slug: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      article_count: z.number(),
    })
    .transform((c): HelpCategory => ({
      slug: c.slug,
      name: c.name,
      description: c.description,
      articleCount: c.article_count,
    })),
);

export const helpArticlesSchema = z.array(z.object(articleFields).transform(toArticle));

export const helpArticleSchema = z
  .object({
    ...articleFields,
    body: z.string(),
    related: z.array(z.object({ slug: z.string(), title: z.string() })),
  })
  .transform((a): HelpArticle => ({ ...toArticle(a), body: a.body, related: a.related }));

export const helpFaqsSchema = z.array(z.object(faqFields).transform(toFaq));

export const adminHelpArticleSchema = z
  .object({ ...articleFields, ...adminArticleFields, body: z.string() })
  .transform((a): AdminHelpArticle => ({ ...toAdminArticle(a), body: a.body }));

export const adminHelpSchema = z
  .object({
    categories: z.array(
      z.object({
        id: z.string(),
        slug: z.string(),
        name: z.string(),
        description: z.string().nullable(),
        sort: z.number(),
        article_count: z.number(),
        faq_count: z.number(),
        updated_at: z.string(),
      }),
    ),
    articles: z.array(
      z.object({ ...articleFields, ...adminArticleFields }).transform(toAdminArticle),
    ),
    faqs: z.array(
      z
        .object({ ...faqFields, ...adminFaqFields })
        .transform((f: Faq & AdminFaq): AdminHelpFaq => ({
          ...toFaq(f),
          categoryId: f.category_id,
          status: f.status,
          sort: f.sort,
        })),
    ),
  })
  .transform((h): AdminHelp => ({
    categories: h.categories.map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      description: c.description,
      sort: c.sort,
      articleCount: c.article_count,
      faqCount: c.faq_count,
      updatedAt: c.updated_at,
    })),
    articles: h.articles,
    faqs: h.faqs,
  }));
