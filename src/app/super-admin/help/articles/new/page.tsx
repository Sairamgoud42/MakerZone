import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { adminListHelp } from "@/modules/support/server";

import { requireAdminPage } from "../../../_lib/require-admin";
import { ArticleForm } from "../../help-forms";

export const metadata: Metadata = { title: "New help article" };

async function NewArticle() {
  const ctx = await requireAdminPage();
  const { categories } = await adminListHelp(ctx.client);
  if (categories.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Articles go in a category.{" "}
        <Link href="/help/categories/new" className="underline">
          Add a category
        </Link>{" "}
        first.
      </p>
    );
  }
  return (
    <SectionCard title="Article">
      <ArticleForm categories={categories} />
    </SectionCard>
  );
}

export default function NewArticlePage() {
  return (
    <PageContainer>
      <PageHeader title="New article" breadcrumbs={[{ label: "Help centre", href: "/help" }]} />
      <Suspense fallback={<CardSkeleton />}>
        <NewArticle />
      </Suspense>
    </PageContainer>
  );
}
