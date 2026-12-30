import { BookOpen } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { listHelpCategories, listHelpFaqs } from "@/modules/support/server";

import { FaqList, HelpSearch, StillStuck } from "./_components/help-parts";

/** The help centre's home: search, the categories and the common questions. */
async function Home() {
  await connection();
  const [categories, faqs] = await Promise.all([listHelpCategories(), listHelpFaqs()]);

  return (
    <>
      {categories.length > 0 && (
        <section aria-labelledby="help-categories" className="flex flex-col gap-3">
          <h2 id="help-categories" className="font-heading text-lg font-semibold">
            Browse by topic
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {categories.map((c) => (
              <li key={c.slug}>
                <Link
                  href={`/help/categories/${c.slug}`}
                  className="flex h-full flex-col gap-1 rounded-xl border bg-card p-4 transition-colors hover:bg-muted/50"
                >
                  <span className="flex items-center gap-2 font-medium">
                    <BookOpen aria-hidden className="size-4 text-primary" />
                    {c.name}
                  </span>
                  {c.description && (
                    <span className="text-sm text-muted-foreground">{c.description}</span>
                  )}
                  <span className="mt-auto pt-1 text-xs text-muted-foreground">
                    {c.articleCount === 1 ? "1 article" : `${c.articleCount} articles`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {faqs.length > 0 && (
        <section aria-labelledby="help-faqs" className="flex flex-col gap-3">
          <h2 id="help-faqs" className="font-heading text-lg font-semibold">
            Common questions
          </h2>
          <FaqList faqs={faqs} />
        </section>
      )}
      {categories.length === 0 && faqs.length === 0 && (
        <p className="text-muted-foreground">There are no articles yet.</p>
      )}
    </>
  );
}

export default function HelpHome() {
  return (
    <>
      <section className="flex flex-col items-center gap-4 py-6 text-center">
        <h1 className="font-heading text-3xl font-semibold tracking-tight">How can we help?</h1>
        <HelpSearch large />
      </section>
      <Suspense fallback={<CardSkeleton />}>
        <Home />
      </Suspense>
      <StillStuck />
    </>
  );
}
