import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import {
  adminDeleteHelpCategory,
  adminGetHelpArticle,
  adminListHelp,
  adminSaveFaq,
  adminSaveHelpArticle,
  adminSaveHelpCategory,
} from "./admin-help";
import { helpError } from "./errors";
import {
  getHelpArticle,
  HELP_CENTRE_TAG,
  listHelpArticles,
  listHelpCategories,
  listHelpFaqs,
} from "./help";

const rpc = vi.hoisted(() => vi.fn());
const cacheTag = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));
vi.mock("next/cache", () => ({ cacheTag, cacheLife: vi.fn() }));

beforeEach(() => {
  rpc.mockReset();
  cacheTag.mockReset();
});

const ID = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const CATEGORY = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";
const REF = { slug: "appointments", name: "Appointments" };
const ARTICLE = {
  slug: "book-an-appointment",
  title: "Book an appointment",
  summary: "From the calendar.",
  category: REF,
  topics: ["appointments", "calendar"],
  published_at: "2026-12-30T05:00:00+00:00",
  updated_at: "2026-12-30T06:00:00+00:00",
};
const FAQ = {
  id: ID,
  question: "Can I use MakerZone on my phone?",
  answer: "Yes.",
  category: null,
  topics: [],
  updated_at: "2026-12-30T06:00:00+00:00",
};

const admin = (reply: { data?: unknown; error?: unknown }) => {
  const call = vi.fn().mockResolvedValue({ data: reply.data ?? null, error: reply.error ?? null });
  return { call, client: { rpc: call } as unknown as SupabaseClient<Database> };
};

describe("public help", () => {
  it("lists categories, tagged for expiry", async () => {
    rpc.mockResolvedValue({
      data: [{ ...REF, description: null, article_count: 2 }],
      error: null,
    });
    await expect(listHelpCategories()).resolves.toEqual([
      { ...REF, description: null, articleCount: 2 },
    ]);
    expect(rpc).toHaveBeenCalledWith("help_categories");
    expect(cacheTag).toHaveBeenCalledWith(HELP_CENTRE_TAG);
  });

  it("lists a topic's articles from the cache", async () => {
    rpc.mockResolvedValue({ data: [ARTICLE], error: null });
    const [article] = await listHelpArticles({ topic: "calendar" });
    expect(article).toEqual({
      slug: ARTICLE.slug,
      title: ARTICLE.title,
      summary: ARTICLE.summary,
      category: REF,
      topics: ARTICLE.topics,
      publishedAt: ARTICLE.published_at,
      updatedAt: ARTICLE.updated_at,
    });
    expect(rpc).toHaveBeenCalledWith("help_articles", {
      p_category: undefined,
      p_topic: "calendar",
      p_query: undefined,
      p_limit: undefined,
    });
    expect(cacheTag).toHaveBeenCalledWith(HELP_CENTRE_TAG);
  });

  it("searches without the cache", async () => {
    rpc.mockResolvedValue({ data: [FAQ], error: null });
    const [faq] = await listHelpFaqs({ q: "phone", limit: 5 });
    expect(faq).toMatchObject({ id: ID, category: null, updatedAt: FAQ.updated_at });
    expect(rpc).toHaveBeenCalledWith("help_faqs", {
      p_category: undefined,
      p_topic: undefined,
      p_query: "phone",
      p_limit: 5,
    });
    expect(cacheTag).not.toHaveBeenCalled();
  });

  it("gives an article with its related articles", async () => {
    rpc.mockResolvedValue({
      data: { ...ARTICLE, body: "Open the calendar.", related: [{ slug: "x-y", title: "X" }] },
      error: null,
    });
    await expect(getHelpArticle("book-an-appointment")).resolves.toMatchObject({
      body: "Open the calendar.",
      related: [{ slug: "x-y", title: "X" }],
    });
    expect(rpc).toHaveBeenCalledWith("help_article", { p_slug: "book-an-appointment" });
  });

  it("gives null for an article that isn't published", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "P0002", message: "article not found" } });
    await expect(getHelpArticle("draft-one")).resolves.toBeNull();
  });

  it("maps a bad search to a field error", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "22023", message: "q: search with 2 to 100 characters" },
    });
    await expect(listHelpArticles({ q: "a" })).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      details: { issues: [{ path: "q", message: "Search with 2 to 100 characters." }] },
    });
  });
});

describe("admin help", () => {
  it("lists everything, drafts too", async () => {
    const c = admin({
      data: {
        categories: [
          {
            id: CATEGORY,
            ...REF,
            description: null,
            sort: 20,
            article_count: 1,
            faq_count: 0,
            updated_at: ARTICLE.updated_at,
          },
        ],
        articles: [{ ...ARTICLE, id: ID, category_id: CATEGORY, status: "draft", sort: 10 }],
        faqs: [{ ...FAQ, category_id: null, status: "published", sort: 100 }],
      },
    });
    const help = await adminListHelp(c.client);
    expect(help.categories[0]).toMatchObject({ id: CATEGORY, articleCount: 1, faqCount: 0 });
    expect(help.articles[0]).toMatchObject({ id: ID, categoryId: CATEGORY, status: "draft" });
    expect(help.faqs[0]).toMatchObject({ categoryId: null, status: "published", sort: 100 });
    expect(c.call).toHaveBeenCalledWith("admin_list_help");
  });

  it("gets an article with its body", async () => {
    const c = admin({
      data: { ...ARTICLE, id: ID, category_id: CATEGORY, status: "published", sort: 0, body: "B" },
    });
    await expect(adminGetHelpArticle(c.client, ID)).resolves.toMatchObject({ id: ID, body: "B" });
    expect(c.call).toHaveBeenCalledWith("admin_help_article", { p_id: ID });
  });

  it("saves in the database's field names", async () => {
    const c = admin({ data: ID });
    await expect(
      adminSaveHelpArticle(c.client, {
        categoryId: CATEGORY,
        slug: "a-b",
        title: "A b c",
        body: "Body",
        status: "published",
        topics: ["calendar"],
        sort: 5,
      }),
    ).resolves.toBe(ID);
    expect(c.call).toHaveBeenCalledWith("admin_save_help_article", {
      p_data: {
        category_id: CATEGORY,
        slug: "a-b",
        title: "A b c",
        summary: null,
        body: "Body",
        status: "published",
        topics: ["calendar"],
        sort: 5,
      },
      p_id: undefined,
    });

    await adminSaveHelpCategory(c.client, { slug: "billing", name: "Billing", sort: 0 }, ID);
    expect(c.call).toHaveBeenLastCalledWith("admin_save_help_category", {
      p_data: { slug: "billing", name: "Billing", description: null, sort: 0 },
      p_id: ID,
    });

    await adminSaveFaq(c.client, {
      categoryId: null,
      question: "Why is it so?",
      answer: "Because.",
      status: "draft",
      topics: [],
      sort: 0,
    });
    expect(c.call).toHaveBeenLastCalledWith("admin_save_faq", {
      p_data: {
        category_id: null,
        question: "Why is it so?",
        answer: "Because.",
        status: "draft",
        topics: [],
        sort: 0,
      },
      p_id: undefined,
    });
  });

  it("maps the database's refusals", async () => {
    await expect(
      adminDeleteHelpCategory(
        admin({
          error: {
            code: "MZ032",
            message: "this category has articles: move or delete them first",
          },
        }).client,
        ID,
      ),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This category has articles: move or delete them first.",
    });
    await expect(
      adminSaveHelpArticle(
        admin({ error: { code: "42501", message: "platform admins only" } }).client,
        {
          categoryId: CATEGORY,
          slug: "a-b",
          title: "A b c",
          body: "Body",
          status: "draft",
          topics: [],
          sort: 0,
        },
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("helpError", () => {
  it("names the form's field", () => {
    expect(helpError({ code: "22023", message: "category_id: choose a category" })).toMatchObject({
      code: "VALIDATION_FAILED",
      details: { issues: [{ path: "categoryId", message: "Choose a category." }] },
    });
    expect(
      helpError({ code: "22023", message: "slug: another article uses this address" }),
    ).toMatchObject({ details: { issues: [{ path: "slug" }] } });
  });

  it("says what wasn't found", () => {
    expect(helpError({ code: "P0002", message: "question not found" })).toMatchObject({
      code: "NOT_FOUND",
      message: "Question not found.",
    });
  });
});
