import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { UpgradeYourPlan } from "@/components/shared/upgrade-link";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { limitFor } from "@/modules/tenants";
import { listBranches, type RequestContext } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { BranchBadge } from "./branch-badge";

export const metadata: Metadata = { title: "Branches" };

function canAddBranch(ctx: RequestContext): boolean {
  return (
    ctx.tenant.status === "active" &&
    ctx.permissions.has("business_admin.branch.create") &&
    ctx.membership.allBranches
  );
}

function branchUsage(ctx: RequestContext) {
  const used = ctx.usage.branches ?? 0;
  const { hard } = limitFor(ctx, "branches");
  return { used, hard, atLimit: hard !== null && used >= hard };
}

async function BranchActions() {
  const ctx = await requireWorkspacePage("/settings/branches");
  if (!ctx.permissions.has("business_admin.branch.view")) return null;
  if (!canAddBranch(ctx) || branchUsage(ctx).atLimit) return null;
  return (
    <Button asChild>
      <Link href="/settings/branches/new">
        <Plus aria-hidden />
        Add branch
      </Link>
    </Button>
  );
}

async function Branches({
  searchParams,
}: {
  searchParams: PageProps<"/settings/branches">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/settings/branches");
  if (!ctx.permissions.has("business_admin.branch.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to branches.
      </p>
    );
  }
  const showAll = (await searchParams).show === "all";
  const branches = await listBranches(ctx.client, ctx.tenant.id, { includeInactive: showAll });
  const { used, hard, atLimit } = branchUsage(ctx);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {used} active {used === 1 ? "branch" : "branches"}
          {hard !== null && <> of {hard} on your plan</>}
          {canAddBranch(ctx) && atLimit && (
            <>
              {". "}
              Branch limit reached.{" "}
              <UpgradeYourPlan
                canSeePlan={ctx.permissions.has("business_admin.subscription.view")}
              />{" "}
              to add more.
            </>
          )}
        </p>
        <Button asChild variant="outline" size="sm">
          <Link href={showAll ? "/settings/branches" : "/settings/branches?show=all"}>
            {showAll ? "Hide inactive" : "Show inactive"}
          </Link>
        </Button>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Branch</TableHead>
            <TableHead scope="col">Code</TableHead>
            <TableHead scope="col">City</TableHead>
            <TableHead scope="col">Phone</TableHead>
            <TableHead scope="col">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {branches.map((branch) => (
            <TableRow
              key={branch.id}
              className={branch.isActive ? undefined : "text-muted-foreground"}
            >
              <TableCell>
                <Link
                  href={`/settings/branches/${branch.id}`}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {branch.name}
                </Link>
              </TableCell>
              <TableCell className="font-mono text-xs">{branch.code}</TableCell>
              <TableCell>{branch.address.city ?? "—"}</TableCell>
              <TableCell>{branch.phone ?? "—"}</TableCell>
              <TableCell>
                <BranchBadge active={branch.isActive} isDefault={branch.isDefault} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export default function BranchesPage({ searchParams }: PageProps<"/settings/branches">) {
  return (
    <PageContainer>
      <PageHeader
        title="Branches"
        actions={
          <Suspense>
            <BranchActions />
          </Suspense>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <Branches searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}
