import type { Metadata } from "next";
import { Suspense } from "react";

import { FilterTabs } from "@/components/shared/filter-tabs";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { DOCUMENT_TYPES, DOCUMENT_TYPE_LABELS, documentTypeSchema } from "@/modules/core";
import { listDocumentNumbering } from "@/modules/core/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { SeriesRow } from "./series-row";

export const metadata: Metadata = { title: "Numbering" };

async function Numbering({
  searchParams,
}: {
  searchParams: PageProps<"/settings/numbering">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/settings/numbering");
  if (!ctx.permissions.has("business_admin.settings.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the numbering settings.
      </p>
    );
  }
  const params = await searchParams;
  const parsed = documentTypeSchema.safeParse(params.type);
  const docType = parsed.success ? parsed.data : "invoice";
  const branches = await listDocumentNumbering(ctx.client, ctx.tenant.id, docType);
  const canEdit =
    ctx.tenant.status === "active" &&
    ctx.membership.allBranches &&
    ctx.permissions.has("business_admin.settings.update");

  return (
    <div className="flex flex-col gap-4">
      <FilterTabs
        label="Document type"
        items={DOCUMENT_TYPES.map((type) => ({
          href: type === "invoice" ? "/settings/numbering" : `/settings/numbering?type=${type}`,
          label: DOCUMENT_TYPE_LABELS[type],
          current: type === docType,
        }))}
      />
      <SectionCard
        title={DOCUMENT_TYPE_LABELS[docType]}
        description={
          <>
            GST allows up to 16 characters, and numbers must be unique for each GSTIN in a financial
            year ({branches[0]?.financialYear ?? "this year"} now). So every branch numbers with its
            own prefix, and numbers never skip.
          </>
        }
        className="p-0"
      >
        {branches.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground">No active branches.</p>
        ) : (
          <ul className="flex flex-col divide-y border-t">
            {branches.map((b) => (
              <SeriesRow key={b.branchId} branch={b} docType={docType} canEdit={canEdit} />
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

export default function NumberingPage(props: PageProps<"/settings/numbering">) {
  return (
    <PageContainer>
      <PageHeader title="Numbering" />
      <Suspense fallback={<CardSkeleton />}>
        <Numbering searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
