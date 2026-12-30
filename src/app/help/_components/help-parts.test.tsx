/** The pieces of the public help pages (Task 12.3). */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { publicEnv } from "@/lib/env/public";
import type { HelpArticleSummary, HelpFaq } from "@/modules/support";

import { ArticleList, FaqList, HelpSearch, StillStuck } from "./help-parts";

const article = (over: Partial<HelpArticleSummary>): HelpArticleSummary => ({
  slug: "book-an-appointment",
  title: "Book an appointment",
  summary: "From the calendar.",
  category: { slug: "appointments", name: "Appointments" },
  topics: ["appointments"],
  publishedAt: "2026-12-30T05:00:00Z",
  updatedAt: "2026-12-30T05:00:00Z",
  ...over,
});

const faq: HelpFaq = {
  id: "f-1",
  question: "Can I use MakerZone on my phone?",
  answer: "Yes: **any** browser.",
  category: null,
  topics: [],
  updatedAt: "2026-12-30T05:00:00Z",
};

describe("help parts", () => {
  it("searches with a plain form", () => {
    render(<HelpSearch defaultValue="booking" />);
    const form = screen.getByRole("search");
    expect(form.getAttribute("action")).toBe("/help/search");
    expect(form.getAttribute("method")).toBe("get");
    expect(
      (screen.getByRole("searchbox", { name: "Search the help centre" }) as HTMLInputElement).value,
    ).toBe("booking");
  });

  it("links articles, with their category when asked", () => {
    render(
      <ArticleList
        articles={[
          article({}),
          article({ slug: "online-booking", title: "Online booking", summary: null }),
        ]}
        showCategory
      />,
    );
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/help/articles/book-an-appointment",
      "/help/articles/online-booking",
    ]);
    expect(links[0]?.textContent).toContain("Appointments · From the calendar.");
    expect(links[1]?.textContent).toContain("Appointments");
  });

  it("opens a question to show its answer", () => {
    const { container } = render(<FaqList faqs={[faq]} />);
    const details = container.querySelector("details");
    expect(details?.open).toBe(false);
    fireEvent.click(screen.getByText(faq.question));
    expect(container.querySelector("strong")?.textContent).toBe("any");
  });

  it("sends people to a support ticket in the workspace", () => {
    render(<StillStuck />);
    expect(screen.getByRole("link", { name: "Contact support" }).getAttribute("href")).toBe(
      `${publicEnv.NEXT_PUBLIC_APP_URL}/support/new`,
    );
  });
});
