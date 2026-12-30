import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { PageHeader } from "@/components/shared/page-header";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { SectionCard } from "@/components/shared/section-card";
import { isAppError } from "@/lib/errors";
import { getBranch, getBusinessSettings } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../../_lib/require-workspace";
import { BranchBadge } from "../branch-badge";
import { BranchForm } from "../branch-form";
import { BranchStatus } from "./branch-status";

export const metadata: Metadata = { title: "Branch" };

async function BranchDetails({ params, searchParams }: PageProps<"/settings/branches/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/settings/branches/${id}`);
  if (!ctx.permissions.has("business_admin.branch.view") || !z.uuid().safeParse(id).success) {
    notFound();
  }

  let branch;
  try {
    branch = await getBranch(ctx.client, id);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  if (branch.tenantId !== ctx.tenant.id) notFound();

  const { settings } = await getBusinessSettings(ctx.client, ctx.tenant.id);
  const created = (await searchParams).created === "1";
  const active = ctx.tenant.status === "active";
  const businessWide = ctx.membership.allBranches;
  const inScope = businessWide || ctx.membership.branchIds.includes(branch.id);
  const canEdit = active && ctx.permissions.has("business_admin.branch.update") && inScope;

  return (
    <>
      <PageHeader
        title={branch.name}
        breadcrumbs={[{ label: "Branches", href: "/settings/branches" }]}
        actions={<BranchBadge active={branch.isActive} isDefault={branch.isDefault} />}
      />
      {created && (
        <p role="status" className="text-sm text-success">
          Branch added. Assign team members to it from Users.
        </p>
      )}
      <div className="flex max-w-3xl flex-col gap-6">
        <SectionCard title="Status">
          <BranchStatus
            id={branch.id}
            name={branch.name}
            isActive={branch.isActive}
            isDefault={branch.isDefault}
            canChangeDefault={
              active && businessWide && ctx.permissions.has("business_admin.branch.update")
            }
            canChangeActive={
              active && businessWide && ctx.permissions.has("business_admin.branch.delete")
            }
          />
        </SectionCard>
        <SectionCard title="Details">
          {!canEdit && (
            <p className="mb-4 text-sm text-muted-foreground">
              {active
                ? "You can view this branch but not change it."
                : "This business is not active, so its branches cannot be changed."}
            </p>
          )}
          <BranchForm branch={branch} businessTimezone={settings.timezone} disabled={!canEdit} />
        </SectionCard>
      </div>
    </>
  );
}

export default function BranchPage(props: PageProps<"/settings/branches/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <BranchDetails {...props} />
      </Suspense>
    </PageContainer>
  );
}
