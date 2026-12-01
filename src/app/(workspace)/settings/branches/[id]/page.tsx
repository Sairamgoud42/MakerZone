import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { isAppError } from "@/lib/errors";
import { getBranch, getBusinessSettings } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../../_lib/require-workspace";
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
      <h1 className="font-heading text-2xl font-semibold tracking-tight">{branch.name}</h1>
      {created && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          Branch added. Assign team members to it from Users.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Status</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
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
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Details</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!canEdit && (
            <p className="mb-4 text-sm text-muted-foreground">
              {active
                ? "You can view this branch but not change it."
                : "This business is not active, so its branches cannot be changed."}
            </p>
          )}
          <BranchForm branch={branch} businessTimezone={settings.timezone} disabled={!canEdit} />
        </CardContent>
      </Card>
    </>
  );
}

export default function BranchPage(props: PageProps<"/settings/branches/[id]">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link
        href="/settings/branches"
        className="text-sm text-muted-foreground hover:text-foreground"
      >
        ← Branches
      </Link>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <BranchDetails {...props} />
      </Suspense>
    </div>
  );
}
