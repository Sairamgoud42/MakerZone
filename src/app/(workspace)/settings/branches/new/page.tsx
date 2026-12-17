import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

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
    <Card>
      <CardContent className="pt-6">
        <BranchForm branch={null} businessTimezone={settings.timezone} />
      </CardContent>
    </Card>
  );
}

export default function NewBranchPage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link
        href="/settings/branches"
        className="text-sm text-muted-foreground hover:text-foreground"
      >
        ← Branches
      </Link>
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Add a branch</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <NewBranch />
      </Suspense>
    </div>
  );
}
