import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { UpgradeYourPlan } from "@/components/shared/upgrade-link";
import { Card, CardContent } from "@/components/ui/card";
import { limitFor } from "@/modules/tenants";
import { getBusinessSettings } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../../_lib/require-workspace";
import { BranchForm } from "../branch-form";

export const metadata: Metadata = { title: "Add a branch" };

async function NewBranch() {
  const ctx = await requireWorkspacePage("/settings/branches/new");
  const allowed =
    ctx.tenant.status === "active" &&
    ctx.permissions.has("business_admin.branch.create") &&
    ctx.membership.allBranches;
  if (!allowed) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You can&apos;t add branches to this business.
      </p>
    );
  }

  const { hard } = limitFor(ctx, "branches");
  if (hard !== null && (ctx.usage.branches ?? 0) >= hard) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        Your plan allows {hard} active {hard === 1 ? "branch" : "branches"}.{" "}
        <UpgradeYourPlan canSeePlan={ctx.permissions.has("business_admin.subscription.view")} />, or
        deactivate a branch, to add another.
      </p>
    );
  }

  const { settings } = await getBusinessSettings(ctx.client, ctx.tenant.id);
  return (
    <Card className="max-w-3xl">
      <CardContent>
        <BranchForm branch={null} businessTimezone={settings.timezone} />
      </CardContent>
    </Card>
  );
}

export default function NewBranchPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Add a branch"
        breadcrumbs={[{ label: "Branches", href: "/settings/branches" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <NewBranch />
      </Suspense>
    </PageContainer>
  );
}
