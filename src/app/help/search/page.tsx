import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { listHelpArticles, listHelpFaqs } from "@/modules/support/server";

import { ArticleList, FaqList, HelpSearch, StillStuck } from "../_components/help-parts";

export const metadata: Metadata = { title: "Search" };

type Props = PageProps<"/help/search">;

/** What matches ?q=, best first: articles, then questions. */
async function Results({ searchParams }: { searchParams: Props["searchParams"] }) {
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
  if (q.length < 2 || q.length > 100) {
    return (
      <>
        <HelpSearch defaultValue={q} />
        <p className="text-muted-foreground">Search with 2 to 100 characters.</p>
      </>
    );
  }
  const [articles, faqs] = await Promise.all([
    listHelpArticles({ q, limit: 20 }),
    listHelpFaqs({ q, limit: 20 }),
  ]);
  const found = articles.length + faqs.length;

  return (
    <>
      <HelpSearch defaultValue={q} />
      <p aria-live="polite" className="text-sm text-muted-foreground">
        {found === 0
          ? `Nothing matches “${q}”. Try other words, or browse the topics.`
          : `${found === 1 ? "1 result" : `${found} results`} for “${q}”`}
      </p>
      {articles.length > 0 && <ArticleList articles={articles} showCategory />}
      {faqs.length > 0 && (
        <section aria-labelledby="search-faqs" className="flex flex-col gap-3">
          <h2 id="search-faqs" className="font-heading text-lg font-semibold">
            Questions
          </h2>
          <FaqList faqs={faqs} />
        </section>
      )}
    </>
  );
}

export default function HelpSearchPage(props: Props) {
  return (
    <>
      <div className="flex flex-col gap-1">
        <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
          <Link href="/help" className="hover:underline">
            Help centre
          </Link>
        </nav>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Search</h1>
      </div>
      <Suspense fallback={<CardSkeleton />}>
        <Results searchParams={props.searchParams} />
      </Suspense>
      <StillStuck />
    </>
  );
}
