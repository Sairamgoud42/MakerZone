import { ChevronDown, ChevronRight, LifeBuoy, Search } from "lucide-react";
import Link from "next/link";

import { Markdown } from "@/components/shared/markdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { publicEnv } from "@/lib/env/public";
import type { HelpArticleSummary, HelpFaq } from "@/modules/support";

/** A search box that sends ?q= to the search page; no script needed. */
export function HelpSearch({ defaultValue, large }: { defaultValue?: string; large?: boolean }) {
  return (
    <form action="/help/search" method="get" role="search" className="flex w-full max-w-xl gap-2">
      <div className="relative flex-1">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          name="q"
          type="search"
          aria-label="Search the help centre"
          defaultValue={defaultValue}
          placeholder="Search, e.g. booking rules"
          minLength={2}
          maxLength={100}
          required
          className={large ? "h-11 pl-9 text-base" : "pl-9"}
        />
      </div>
      <Button type="submit" size={large ? "lg" : "default"}>
        Search
      </Button>
    </form>
  );
}

/** Articles as links, with their summaries. */
export function ArticleList({
  articles,
  showCategory = false,
}: {
  articles: readonly HelpArticleSummary[];
  showCategory?: boolean;
}) {
  return (
    <ul className="flex flex-col divide-y rounded-xl border bg-card">
      {articles.map((a) => (
        <li key={a.slug}>
          <Link
            href={`/help/articles/${a.slug}`}
            className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-medium">{a.title}</span>
              {(a.summary || showCategory) && (
                <span className="text-sm text-muted-foreground">
                  {showCategory && <span className="font-medium">{a.category.name}</span>}
                  {showCategory && a.summary && " · "}
                  {a.summary}
                </span>
              )}
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Questions that open to show their answers; no script needed. */
export function FaqList({ faqs }: { faqs: readonly HelpFaq[] }) {
  return (
    <div className="flex flex-col divide-y rounded-xl border bg-card">
      {faqs.map((f) => (
        <details key={f.id} className="group px-4 py-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium [&::-webkit-details-marker]:hidden">
            {f.question}
            <ChevronDown
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </summary>
          <Markdown source={f.answer} className="pt-2 text-muted-foreground" />
        </details>
      ))}
    </div>
  );
}

/** Where to go when the help centre doesn't answer it: a ticket, in the workspace. */
export function StillStuck() {
  return (
    <aside className="flex flex-col items-start gap-3 rounded-xl border bg-muted/30 p-5 sm:flex-row sm:items-center">
      <LifeBuoy aria-hidden className="size-6 shrink-0 text-primary" />
      <div className="flex flex-1 flex-col gap-0.5">
        <p className="font-medium">Still need help?</p>
        <p className="text-sm text-muted-foreground">
          Open a ticket and MakerZone support will answer, within a day for most questions.
        </p>
      </div>
      <Button asChild variant="outline">
        <a href={`${publicEnv.NEXT_PUBLIC_APP_URL}/support/new`}>Contact support</a>
      </Button>
    </aside>
  );
}
