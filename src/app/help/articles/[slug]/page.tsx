import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { Markdown } from "@/components/shared/markdown";
import { HELP_SLUG } from "@/modules/support";
import { getHelpArticle } from "@/modules/support/server";

import { StillStuck } from "../../_components/help-parts";

type Props = PageProps<"/help/articles/[slug]">;

const DATE = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const article = HELP_SLUG.test(slug) ? await getHelpArticle(slug).catch(() => null) : null;
  return {
    title: article?.title ?? "Help article",
    description: article?.summary ?? undefined,
  };
}

/** One article, in Markdown, with others from its category. */
async function Article({ params }: { params: Props["params"] }) {
  const { slug } = await params;
  await connection();
  if (!HELP_SLUG.test(slug)) notFound();
  const article = await getHelpArticle(slug);
  if (!article) notFound();

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <article className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
            <Link href="/help" className="hover:underline">
              Help centre
            </Link>
            {" / "}
            <Link href={`/help/categories/${article.category.slug}`} className="hover:underline">
              {article.category.name}
            </Link>
          </nav>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{article.title}</h1>
          {article.summary && <p className="text-muted-foreground">{article.summary}</p>}
          <p className="text-xs text-muted-foreground">
            Updated{" "}
            <time dateTime={article.updatedAt}>{DATE.format(new Date(article.updatedAt))}</time>
          </p>
        </div>
        <Markdown source={article.body} className="text-base" />
      </article>
      {article.related.length > 0 && (
        <aside aria-labelledby="related" className="flex flex-col gap-2 lg:sticky lg:top-6">
          <h2 id="related" className="text-sm font-semibold">
            More in {article.category.name}
          </h2>
          <ul className="flex flex-col gap-1.5 text-sm">
            {article.related.map((r) => (
              <li key={r.slug}>
                <Link href={`/help/articles/${r.slug}`} className="text-primary hover:underline">
                  {r.title}
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  );
}

export default function HelpArticlePage(props: Props) {
  return (
    <>
      <Suspense fallback={<CardSkeleton />}>
        <Article params={props.params} />
      </Suspense>
      <StillStuck />
    </>
  );
}
