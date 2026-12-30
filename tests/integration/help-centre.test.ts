/**
 * Task 12.3: the help centre through the real routes. Anyone can read what is
 * published (signed out); platform admins with MFA write it. (Every rule in
 * detail: pgTAP 095.)
 *
 *   Asha is a Support Admin who passed MFA; Gita is signed in but is no
 *   platform admin.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  DELETE as deleteArticle,
  GET as adminArticle,
  PUT as putArticle,
} from "@/app/api/v1/admin/help/articles/[id]/route";
import { POST as postArticle } from "@/app/api/v1/admin/help/articles/route";
import {
  DELETE as deleteCategory,
  PUT as putCategory,
} from "@/app/api/v1/admin/help/categories/[id]/route";
import { POST as postCategory } from "@/app/api/v1/admin/help/categories/route";
import { DELETE as deleteFaq } from "@/app/api/v1/admin/help/faqs/[id]/route";
import { POST as postFaq } from "@/app/api/v1/admin/help/faqs/route";
import { GET as adminHelp } from "@/app/api/v1/admin/help/route";
import { GET as article } from "@/app/api/v1/help/articles/[slug]/route";
import { GET as articles } from "@/app/api/v1/help/articles/route";
import { GET as categories } from "@/app/api/v1/help/categories/route";
import { GET as faqs } from "@/app/api/v1/help/faqs/route";

import {
  INTEGRATION,
  call,
  createUser,
  createVerifiedPlatformAdmin,
  slug,
  type TestUser,
} from "./support";

// Outside a Next.js request there is no cache: the cached reads just run.
vi.mock("next/cache", async (original) => ({
  ...(await original<typeof import("next/cache")>()),
  cacheTag: vi.fn(),
  cacheLife: vi.fn(),
  revalidateTag: vi.fn(),
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

type Summary = { slug: string; title: string; category: { slug: string } };
type Help = {
  categories: { id: string; slug: string; articleCount: number; faqCount: number }[];
  articles: { id: string; slug: string; status: string }[];
  faqs: { id: string; categoryId: string | null }[];
};

describe.skipIf(!INTEGRATION)("help centre", () => {
  let asha: TestUser, gita: TestUser;

  beforeAll(async () => {
    [asha, gita] = await Promise.all([
      createVerifiedPlatformAdmin("asha-help", "support_admin"),
      createUser("gita-help"),
    ]);
  }, 60_000);

  it("shows the starter content to anyone", async () => {
    const list = await call(categories, "/api/v1/help/categories");
    expect(list.status).toBe(200);
    const slugs = (list.json.data as { slug: string }[]).map((c) => c.slug);
    expect(slugs).toEqual(expect.arrayContaining(["getting-started", "appointments", "billing"]));

    const forCalendar = await call(articles, "/api/v1/help/articles?topic=calendar");
    expect((forCalendar.json.data as Summary[]).map((a) => a.slug)).toContain(
      "book-an-appointment",
    );

    const one = await call(article, "/api/v1/help/articles/book-an-appointment", {
      params: { slug: "book-an-appointment" },
    });
    expect(one.status).toBe(200);
    expect(one.json).toMatchObject({
      slug: "book-an-appointment",
      category: { slug: "appointments" },
      related: expect.arrayContaining([expect.objectContaining({ slug: "online-booking" })]),
    });
    expect(typeof one.json.body).toBe("string");

    const search = await call(faqs, "/api/v1/help/faqs?q=phone");
    expect((search.json.data as { question: string }[]).map((f) => f.question)).toContain(
      "Can I use MakerZone on my phone or tablet?",
    );
  });

  it("refuses a bad query and a missing article", async () => {
    const bad = await call(articles, "/api/v1/help/articles?q=a");
    expect(bad.status).toBe(422);
    const missing = await call(article, "/api/v1/help/articles/no-such-article", {
      params: { slug: "no-such-article" },
    });
    expect(missing.status).toBe(404);
  });

  // Signed out, the admin routes read the session cookie, which needs a real
  // Next.js request; the E2E smoke tests cover that.
  it("hides the admin routes from users who are not platform admins", async () => {
    expect((await call(adminHelp, "/api/v1/admin/help", { token: gita.token })).status).toBe(404);
    const notAdmin = await call(postCategory, "/api/v1/admin/help/categories", {
      token: gita.token,
      method: "POST",
      body: { slug: slug("nope"), name: "Nope" },
    });
    expect(notAdmin.status).toBe(404);
  });

  it("publishes a draft, refuses deleting a category in use, and keeps its questions", async () => {
    const as = { token: asha.token };
    const categorySlug = slug("help-guides");
    const created = await call(postCategory, "/api/v1/admin/help/categories", {
      ...as,
      method: "POST",
      body: { slug: categorySlug, name: "Guides", sort: 900 },
    });
    expect(created.status).toBe(201);
    const categoryId = created.json.id as string;

    const duplicate = await call(postCategory, "/api/v1/admin/help/categories", {
      ...as,
      method: "POST",
      body: { slug: categorySlug, name: "Guides again" },
    });
    expect(duplicate.status).toBe(422);
    expect(duplicate.json.error).toMatchObject({ details: { issues: [{ path: "slug" }] } });

    const articleSlug = slug("help-move");
    const body = {
      categoryId,
      slug: articleSlug,
      title: "Move an appointment",
      body: "Drag it to the new time.",
      topics: ["calendar"],
    };
    const draft = await call(postArticle, "/api/v1/admin/help/articles", {
      ...as,
      method: "POST",
      body,
    });
    expect(draft.status).toBe(201);
    const articleId = draft.json.id as string;
    const hidden = await call(article, `/api/v1/help/articles/${articleSlug}`, {
      params: { slug: articleSlug },
    });
    expect(hidden.status).toBe(404);

    const published = await call(putArticle, `/api/v1/admin/help/articles/${articleId}`, {
      ...as,
      method: "PUT",
      params: { id: articleId },
      body: { ...body, status: "published" },
    });
    expect(published.status).toBe(204);
    const shown = await call(article, `/api/v1/help/articles/${articleSlug}`, {
      params: { slug: articleSlug },
    });
    expect(shown.status).toBe(200);
    expect(shown.json).toMatchObject({ title: "Move an appointment", topics: ["calendar"] });
    const edited = await call(adminArticle, `/api/v1/admin/help/articles/${articleId}`, {
      ...as,
      params: { id: articleId },
    });
    expect(edited.json).toMatchObject({ status: "published", body: "Drag it to the new time." });

    const faq = await call(postFaq, "/api/v1/admin/help/faqs", {
      ...as,
      method: "POST",
      body: {
        categoryId,
        question: "Can I move a booking?",
        answer: "Yes.",
        status: "published",
      },
    });
    expect(faq.status).toBe(201);
    const faqId = faq.json.id as string;

    const inUse = await call(deleteCategory, `/api/v1/admin/help/categories/${categoryId}`, {
      ...as,
      method: "DELETE",
      params: { id: categoryId },
    });
    expect(inUse.status).toBe(409);

    const renamed = await call(putCategory, `/api/v1/admin/help/categories/${categoryId}`, {
      ...as,
      method: "PUT",
      params: { id: categoryId },
      body: { slug: categorySlug, name: "How-to guides", sort: 900 },
    });
    expect(renamed.status).toBe(204);

    const before = (await call(adminHelp, "/api/v1/admin/help", as)).json as unknown as Help;
    expect(before.categories.find((c) => c.id === categoryId)).toMatchObject({
      articleCount: 1,
      faqCount: 1,
    });

    expect(
      (
        await call(deleteArticle, `/api/v1/admin/help/articles/${articleId}`, {
          ...as,
          method: "DELETE",
          params: { id: articleId },
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await call(deleteCategory, `/api/v1/admin/help/categories/${categoryId}`, {
          ...as,
          method: "DELETE",
          params: { id: categoryId },
        })
      ).status,
    ).toBe(204);

    const after = (await call(adminHelp, "/api/v1/admin/help", as)).json as unknown as Help;
    expect(after.categories.some((c) => c.id === categoryId)).toBe(false);
    expect(after.articles.some((a) => a.id === articleId)).toBe(false);
    expect(after.faqs.find((f) => f.id === faqId)).toMatchObject({ categoryId: null });

    expect(
      (
        await call(deleteFaq, `/api/v1/admin/help/faqs/${faqId}`, {
          ...as,
          method: "DELETE",
          params: { id: faqId },
        })
      ).status,
    ).toBe(204);
  });
});
