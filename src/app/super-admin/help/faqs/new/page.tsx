import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { adminListHelp } from "@/modules/support/server";

import { requireAdminPage } from "../../../_lib/require-admin";
import { FaqForm } from "../../help-forms";

export const metadata: Metadata = { title: "New question" };

async function NewFaq() {
  const ctx = await requireAdminPage();
  const { categories } = await adminListHelp(ctx.client);
  return (
    <SectionCard title="Question">
      <FaqForm categories={categories} />
    </SectionCard>
  );
}

export default function NewFaqPage() {
  return (
    <PageContainer>
      <PageHeader
        title="New question"
        breadcrumbs={[{ label: "Help centre", href: "/help?tab=faqs" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <NewFaq />
      </Suspense>
    </PageContainer>
  );
}
