import { ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { publicEnv } from "@/lib/env/public";
import { isAppError } from "@/lib/errors";
import { adminGetHelpArticle, adminListHelp } from "@/modules/support/server";

import { requireAdminPage } from "../../../_lib/require-admin";
import { ArticleForm } from "../../help-forms";

export const metadata: Metadata = { title: "Help article" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function EditArticle({
  params,
}: {
  params: PageProps<"/super-admin/help/articles/[id]">["params"];
}) {
  const ctx = await requireAdminPage();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [article, { categories }] = await Promise.all([
    adminGetHelpArticle(ctx.client, id).catch((error: unknown) => {
      if (isAppError(error) && error.code === "NOT_FOUND") notFound();
      throw error;
    }),
    adminListHelp(ctx.client),
  ]);

  return (
    <>
      <PageHeader
        title={article.title}
        description={`In ${article.category.name}`}
        breadcrumbs={[{ label: "Help centre", href: "/help" }]}
        actions={
          article.status === "published" && (
            <Button asChild variant="outline">
              <a
                href={`${publicEnv.NEXT_PUBLIC_APP_URL}/help/articles/${article.slug}`}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink aria-hidden /> View it
              </a>
            </Button>
          )
        }
      />
      <SectionCard title="Article">
        <ArticleForm key={article.updatedAt} article={article} categories={categories} />
      </SectionCard>
    </>
  );
}

export default function EditArticlePage(props: PageProps<"/super-admin/help/articles/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <EditArticle params={props.params} />
      </Suspense>
    </PageContainer>
  );
}
