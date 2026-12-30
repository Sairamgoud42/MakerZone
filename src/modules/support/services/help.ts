/**
 * Reading the help centre (Task 12.3). Public: no session, the help_*
 * functions return only what is published. Cached for a few minutes and
 * tagged; admin changes expire HELP_CENTRE_TAG so they show at once. A
 * search isn't cached (any text can be searched for).
 */
import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cacheLife, cacheTag } from "next/cache";

import { publicEnv } from "@/lib/env/public";
import type { Database } from "@/types/database";

import type {
  HelpArticle,
  HelpArticleSummary,
  HelpCategory,
  HelpFaq,
  HelpListQuery,
} from "../help";
import { helpError } from "./errors";
import {
  helpArticleSchema,
  helpArticlesSchema,
  helpCategoriesSchema,
  helpFaqsSchema,
} from "./help-parse";
import { parse } from "./parse";

/** Cache tag of everything published; expire it after a change. */
export const HELP_CENTRE_TAG = "help-centre";

let anonClient: SupabaseClient<Database> | undefined;
function anon(): SupabaseClient<Database> {
  anonClient ??= createClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
  return anonClient;
}

type Filters = { category?: string; topic?: string; q?: string; limit?: number };
const args = (f: Filters) => ({
  p_category: f.category,
  p_topic: f.topic,
  p_query: f.q,
  p_limit: f.limit,
});

async function fetchArticles(filters: Filters): Promise<HelpArticleSummary[]> {
  const { data, error } = await anon().rpc("help_articles", args(filters));
  if (error) throw helpError(error);
  return parse(helpArticlesSchema, data, "help_articles");
}

async function fetchFaqs(filters: Filters): Promise<HelpFaq[]> {
  const { data, error } = await anon().rpc("help_faqs", args(filters));
  if (error) throw helpError(error);
  return parse(helpFaqsSchema, data, "help_faqs");
}

async function cachedArticles(
  category: string | null,
  topic: string | null,
  limit: number | null,
): Promise<HelpArticleSummary[]> {
  "use cache";
  cacheTag(HELP_CENTRE_TAG);
  cacheLife("minutes");
  return fetchArticles({
    category: category ?? undefined,
    topic: topic ?? undefined,
    limit: limit ?? undefined,
  });
}

async function cachedFaqs(
  category: string | null,
  topic: string | null,
  limit: number | null,
): Promise<HelpFaq[]> {
  "use cache";
  cacheTag(HELP_CENTRE_TAG);
  cacheLife("minutes");
  return fetchFaqs({
    category: category ?? undefined,
    topic: topic ?? undefined,
    limit: limit ?? undefined,
  });
}

/** Categories with something published, in order. */
export async function listHelpCategories(): Promise<HelpCategory[]> {
  "use cache";
  cacheTag(HELP_CENTRE_TAG);
  cacheLife("minutes");
  const { data, error } = await anon().rpc("help_categories");
  if (error) throw helpError(error);
  return parse(helpCategoriesSchema, data, "help_categories");
}

/** Published articles: of a category, for a topic, or matching a search (best first). */
export async function listHelpArticles(query: HelpListQuery = {}): Promise<HelpArticleSummary[]> {
  if (query.q) return fetchArticles(query);
  return cachedArticles(query.category ?? null, query.topic ?? null, query.limit ?? null);
}

/** Published questions: of a category, for a topic, or matching a search. */
export async function listHelpFaqs(query: HelpListQuery = {}): Promise<HelpFaq[]> {
  if (query.q) return fetchFaqs(query);
  return cachedFaqs(query.category ?? null, query.topic ?? null, query.limit ?? null);
}

/** A published article, or null. */
export async function getHelpArticle(slug: string): Promise<HelpArticle | null> {
  "use cache";
  cacheTag(HELP_CENTRE_TAG);
  cacheLife("minutes");
  const { data, error } = await anon().rpc("help_article", { p_slug: slug });
  if (error) {
    if (error.code === "P0002") return null;
    throw helpError(error);
  }
  return parse(helpArticleSchema, data, "help_article");
}
