import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { adminListHelp } from "@/modules/support/server";

import { requireAdminPage } from "../../../_lib/require-admin";
import { CategoryForm } from "../../help-forms";

export const metadata: Metadata = { title: "Help category" };

async function EditCategory({
  params,
}: {
  params: PageProps<"/super-admin/help/categories/[id]">["params"];
}) {
  const ctx = await requireAdminPage();
  const { id } = await params;
  const { categories } = await adminListHelp(ctx.client);
  const category = categories.find((c) => c.id === id);
  if (!category) notFound();

  return (
    <>
      <PageHeader
        title={category.name}
        description={`${category.articleCount === 1 ? "1 article" : `${category.articleCount} articles`} · ${category.faqCount === 1 ? "1 question" : `${category.faqCount} questions`}`}
        breadcrumbs={[{ label: "Help centre", href: "/help?tab=categories" }]}
      />
      <SectionCard title="Category">
        <CategoryForm key={category.updatedAt} category={category} />
      </SectionCard>
    </>
  );
}

export default function EditCategoryPage(props: PageProps<"/super-admin/help/categories/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <EditCategory params={props.params} />
      </Suspense>
    </PageContainer>
  );
}
