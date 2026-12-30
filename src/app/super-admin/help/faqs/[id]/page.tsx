import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { adminListHelp } from "@/modules/support/server";

import { requireAdminPage } from "../../../_lib/require-admin";
import { FaqForm } from "../../help-forms";

export const metadata: Metadata = { title: "Question" };

async function EditFaq({ params }: { params: PageProps<"/super-admin/help/faqs/[id]">["params"] }) {
  const ctx = await requireAdminPage();
  const { id } = await params;
  const { faqs, categories } = await adminListHelp(ctx.client);
  const faq = faqs.find((f) => f.id === id);
  if (!faq) notFound();

  return (
    <>
      <PageHeader
        title={faq.question}
        breadcrumbs={[{ label: "Help centre", href: "/help?tab=faqs" }]}
      />
      <SectionCard title="Question">
        <FaqForm key={faq.updatedAt} faq={faq} categories={categories} />
      </SectionCard>
    </>
  );
}

export default function EditFaqPage(props: PageProps<"/super-admin/help/faqs/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <EditFaq params={props.params} />
      </Suspense>
    </PageContainer>
  );
}
