import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";

import { requireAdminPage } from "../../../_lib/require-admin";
import { CategoryForm } from "../../help-forms";

export const metadata: Metadata = { title: "New help category" };

async function NewCategory() {
  await requireAdminPage();
  return (
    <SectionCard title="Category">
      <CategoryForm />
    </SectionCard>
  );
}

export default function NewCategoryPage() {
  return (
    <PageContainer>
      <PageHeader
        title="New category"
        breadcrumbs={[{ label: "Help centre", href: "/help?tab=categories" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <NewCategory />
      </Suspense>
    </PageContainer>
  );
}
