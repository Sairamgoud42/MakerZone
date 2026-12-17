import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { UpgradeYourPlan } from "@/components/shared/upgrade-link";
import { Button } from "@/components/ui/button";
import { limitFor } from "@/modules/tenants";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";

export const metadata: Metadata = { title: "Branches" };

function StatusBadge({ active, isDefault }: { active: boolean; isDefault: boolean }) {
  if (isDefault) {
    return (
      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
        Default
      </span>
    );
  }
  return active ? (
    <span className="text-xs text-muted-foreground">Active</span>
  ) : (
    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
      Inactive
    </span>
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

  const used = ctx.usage.branches ?? 0;
  const { hard } = limitFor(ctx, "branches");
  const atLimit = hard !== null && used >= hard;
  const canCreate =
    ctx.tenant.status === "active" &&
    ctx.permissions.has("business_admin.branch.create") &&
    ctx.membership.allBranches;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {used} active {used === 1 ? "branch" : "branches"}
          {hard !== null && <> of {hard} on your plan</>}
        </p>
        <div className="flex items-center gap-3">
          <Link
            href={showAll ? "/settings/branches" : "/settings/branches?show=all"}
            className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {showAll ? "Hide inactive" : "Show inactive"}
          </Link>
          {canCreate &&
            (atLimit ? (
              <span className="text-sm text-muted-foreground">
                Branch limit reached.{" "}
                <UpgradeYourPlan
                  canSeePlan={ctx.permissions.has("business_admin.subscription.view")}
                />{" "}
                to add more.
              </span>
            ) : (
              <Button asChild size="sm">
                <Link href="/settings/branches/new">Add branch</Link>
              </Button>
            ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">
                Branch
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Code
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                City
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Phone
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Status
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {branches.map((branch) => (
              <tr key={branch.id} className={branch.isActive ? undefined : "text-muted-foreground"}>
                <td className="px-4 py-2">
                  <Link
                    href={`/settings/branches/${branch.id}`}
                    className="font-medium underline-offset-4 hover:underline"
                  >
                    {branch.name}
                  </Link>
                </td>
                <td className="px-4 py-2 font-mono text-xs">{branch.code}</td>
                <td className="px-4 py-2">{branch.address.city ?? "—"}</td>
                <td className="px-4 py-2">{branch.phone ?? "—"}</td>
                <td className="px-4 py-2">
                  <StatusBadge active={branch.isActive} isDefault={branch.isDefault} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function BranchesPage({ searchParams }: PageProps<"/settings/branches">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Branches</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Branches searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
