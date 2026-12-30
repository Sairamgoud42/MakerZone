import { describe, expect, it } from "vitest";

import {
  faqInputSchema,
  HELP_TOPIC,
  HELP_TOPIC_HINTS,
  helpArticleInputSchema,
  helpCategoryInputSchema,
  helpListQuerySchema,
  parseTopics,
  slugify,
} from "./help";

const CATEGORY = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((i) => i.message) ?? [];

describe("slugify", () => {
  it("makes an address from a title", () => {
    expect(slugify("Book an appointment")).toBe("book-an-appointment");
    expect(slugify("  What's new? -- Café & spa!  ")).toBe("what-s-new-cafe-spa");
  });

  it("keeps to 80 characters without a trailing hyphen", () => {
    const slug = slugify(`${"a".repeat(79)} b`);
    expect(slug).toBe("a".repeat(79));
    expect(slugify("x".repeat(200))).toHaveLength(80);
  });

  it("gives nothing for a title without letters or digits", () => {
    expect(slugify("¿¡ !")).toBe("");
  });
});

describe("parseTopics", () => {
  it("splits on commas and spaces, lowercases and drops repeats", () => {
    expect(parseTopics("appointments, Booking  booking,,settings.users ")).toEqual([
      "appointments",
      "booking",
      "settings.users",
    ]);
    expect(parseTopics("  ")).toEqual([]);
  });
});

describe("HELP_TOPIC_HINTS", () => {
  it("are all valid topic keys", () => {
    for (const topic of HELP_TOPIC_HINTS) expect(topic).toMatch(HELP_TOPIC);
  });
});

describe("helpListQuerySchema", () => {
  it("reads a search, a category, a topic and a limit", () => {
    expect(
      helpListQuerySchema.parse({
        q: " book ",
        category: "billing",
        topic: "Calendar",
        limit: "5",
      }),
    ).toEqual({ q: "book", category: "billing", topic: "calendar", limit: 5 });
  });

  it("ignores blanks", () => {
    expect(helpListQuerySchema.parse({ q: " ", category: "", topic: "" })).toEqual({});
  });

  it("refuses a one-letter search, a bad category and a big limit", () => {
    expect(messages(helpListQuerySchema.safeParse({ q: "a" }))).toEqual([
      "Search with 2 to 100 characters.",
    ]);
    expect(helpListQuerySchema.safeParse({ category: "Not A Slug" }).success).toBe(false);
    expect(helpListQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
  });
});

describe("helpCategoryInputSchema", () => {
  it("defaults the sort and blanks the description", () => {
    expect(
      helpCategoryInputSchema.parse({ slug: "billing", name: " Billing ", description: " " }),
    ).toEqual({ slug: "billing", name: "Billing", description: null, sort: 0 });
  });

  it("refuses unknown fields and a bad address", () => {
    expect(
      helpCategoryInputSchema.safeParse({ slug: "billing", name: "Billing", colour: "red" })
        .success,
    ).toBe(false);
    expect(messages(helpCategoryInputSchema.safeParse({ slug: "Bad--slug", name: "Bi" }))).toEqual([
      "Use lowercase letters, digits and single hyphens.",
    ]);
  });
});

describe("helpArticleInputSchema", () => {
  const article = {
    categoryId: CATEGORY,
    slug: "book-an-appointment",
    title: "Book an appointment",
    body: "## Steps\n\n1. Open the calendar.",
  };

  it("defaults to a draft and sorts and dedupes topics", () => {
    expect(
      helpArticleInputSchema.parse({
        ...article,
        topics: ["Calendar", "appointments", "calendar"],
      }),
    ).toEqual({
      ...article,
      status: "draft",
      topics: ["appointments", "calendar"],
      sort: 0,
    });
  });

  it("needs a category, a title and a body", () => {
    expect(
      messages(helpArticleInputSchema.safeParse({ ...article, categoryId: "x", body: "  " })),
    ).toEqual(["Choose a category.", "Write the article."]);
    expect(helpArticleInputSchema.safeParse({ ...article, title: "Hi" }).success).toBe(false);
  });

  it("refuses more than ten topics or a bad topic", () => {
    const many = Array.from({ length: 11 }, (_, i) => `topic${i}`);
    expect(messages(helpArticleInputSchema.safeParse({ ...article, topics: many }))).toEqual([
      "Use at most 10 topics.",
    ]);
    expect(helpArticleInputSchema.safeParse({ ...article, topics: ["9lives"] }).success).toBe(
      false,
    );
  });
});

describe("faqInputSchema", () => {
  it("lets a question have no category", () => {
    expect(
      faqInputSchema.parse({
        categoryId: "",
        question: "Can I use it on a phone?",
        answer: "Yes.",
        status: "published",
      }),
    ).toEqual({
      categoryId: null,
      question: "Can I use it on a phone?",
      answer: "Yes.",
      status: "published",
      topics: [],
      sort: 0,
    });
  });

  it("refuses a short question, an empty answer and a bad status", () => {
    expect(
      messages(faqInputSchema.safeParse({ question: "Why", answer: "", status: "live" })),
    ).toEqual(["Use 5 to 300 characters.", "Write the answer.", "Choose draft or published."]);
  });
});
