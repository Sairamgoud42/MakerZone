import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { HELP_SLUG } from "@/modules/support";
import { listHelpArticles, listHelpCategories, listHelpFaqs } from "@/modules/support/server";

import { ArticleList, FaqList, StillStuck } from "../../_components/help-parts";

type Props = PageProps<"/help/categories/[slug]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const category = HELP_SLUG.test(slug)
    ? (await listHelpCategories().catch(() => [])).find((c) => c.slug === slug)
    : undefined;
  return {
    title: category?.name ?? "Help topic",
    description: category?.description ?? undefined,
  };
}

/** One category: its articles, then its questions. */
async function Category({ params }: { params: Props["params"] }) {
  const { slug } = await params;
  await connection();
  if (!HELP_SLUG.test(slug)) notFound();
  const category = (await listHelpCategories()).find((c) => c.slug === slug);
  if (!category) notFound();
  const [articles, faqs] = await Promise.all([
    listHelpArticles({ category: slug }),
    listHelpFaqs({ category: slug }),
  ]);

  return (
    <>
      <div className="flex flex-col gap-1">
        <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
          <Link href="/help" className="hover:underline">
            Help centre
          </Link>
        </nav>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{category.name}</h1>
        {category.description && <p className="text-muted-foreground">{category.description}</p>}
      </div>
      {articles.length > 0 && <ArticleList articles={articles} />}
      {faqs.length > 0 && (
        <section aria-labelledby="category-faqs" className="flex flex-col gap-3">
          <h2 id="category-faqs" className="font-heading text-lg font-semibold">
            Questions
          </h2>
          <FaqList faqs={faqs} />
        </section>
      )}
    </>
  );
}

export default function HelpCategoryPage(props: Props) {
  return (
    <>
      <Suspense fallback={<CardSkeleton />}>
        <Category params={props.params} />
      </Suspense>
      <StillStuck />
    </>
  );
}
