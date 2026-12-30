import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { HELP_TOPIC } from "@/modules/support";
import { listHelpArticles, listHelpFaqs } from "@/modules/support/server";

import { ArticleList, FaqList, HelpSearch, StillStuck } from "../../_components/help-parts";

export const metadata: Metadata = { title: "Help with this page" };

type Props = PageProps<"/help/topics/[topic]">;

/**
 * The help for a page of the app (contextual help, Task 12.3): the articles
 * and questions tagged with its topic. HelpLink in the app links here.
 */
async function Topic({ params }: { params: Props["params"] }) {
  const { topic } = await params;
  await connection();
  if (!HELP_TOPIC.test(topic)) notFound();
  const [articles, faqs] = await Promise.all([
    listHelpArticles({ topic }),
    listHelpFaqs({ topic }),
  ]);

  if (articles.length === 0 && faqs.length === 0) {
    return (
      <p className="text-muted-foreground">
        There is no help for this page yet. Search the help centre above, or browse its sections.
      </p>
    );
  }
  return (
    <>
      {articles.length > 0 && <ArticleList articles={articles} showCategory />}
      {faqs.length > 0 && (
        <section aria-labelledby="topic-faqs" className="flex flex-col gap-3">
          <h2 id="topic-faqs" className="font-heading text-lg font-semibold">
            Questions
          </h2>
          <FaqList faqs={faqs} />
        </section>
      )}
    </>
  );
}

export default function HelpTopicPage(props: Props) {
  return (
    <>
      <div className="flex flex-col gap-1">
        <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
          <Link href="/help" className="hover:underline">
            Help centre
          </Link>
        </nav>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Help with this page</h1>
      </div>
      <HelpSearch />
      <Suspense fallback={<CardSkeleton />}>
        <Topic params={props.params} />
      </Suspense>
      <StillStuck />
    </>
  );
}
