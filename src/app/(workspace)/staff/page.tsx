import { Plus, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { FilterTabs } from "@/components/shared/filter-tabs";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { listStaffQuerySchema, staffInitials } from "@/modules/core";
import { listStaff } from "@/modules/core/server";
import { formatPhone } from "@/modules/customers";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";

export const metadata: Metadata = { title: "Staff" };

function staffHref(branchId: string | undefined, all: boolean) {
  const params = new URLSearchParams();
  if (branchId) params.set("branchId", branchId);
  if (all) params.set("includeInactive", "true");
  const query = params.toString();
  return query ? `/staff?${query}` : "/staff";
}

async function StaffActions() {
  const ctx = await requireWorkspacePage("/staff");
  if (!ctx.permissions.has("core.staff.view")) return null;
  return (
    <>
      {ctx.enabledModules.has("appointments") && ctx.permissions.has("core.staff_leave.view") && (
        <Button asChild size="sm" variant="outline">
          <Link href="/staff/leave">Leave</Link>
        </Button>
      )}
      {ctx.tenant.status === "active" && ctx.permissions.has("core.staff.create") && (
        <Button asChild size="sm">
          <Link href="/staff/new">
            <Plus aria-hidden />
            Add staff member
          </Link>
        </Button>
      )}
    </>
  );
}

async function Staff({ searchParams }: { searchParams: PageProps<"/staff">["searchParams"] }) {
  const ctx = await requireWorkspacePage("/staff");
  if (!ctx.permissions.has("core.staff.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to staff profiles.
      </p>
    );
  }
  const params = await searchParams;
  const parsed = listStaffQuerySchema.safeParse({
    branchId: typeof params.branchId === "string" ? params.branchId : undefined,
    includeInactive: params.includeInactive === "true" ? "true" : undefined,
  });
  const query = parsed.success ? parsed.data : listStaffQuerySchema.parse({});
  const [staff, branches] = await Promise.all([
    listStaff(ctx.client, ctx.tenant.id, query),
    listBranches(ctx.client, ctx.tenant.id),
  ]);
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const canCreate = ctx.tenant.status === "active" && ctx.permissions.has("core.staff.create");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterTabs
          label="Filter by branch"
          items={[
            {
              href: staffHref(undefined, query.includeInactive),
              label: "All branches",
              current: !query.branchId,
            },
            ...(branches.length > 1 ? branches : []).map((b) => ({
              href: staffHref(b.id, query.includeInactive),
              label: b.name,
              current: query.branchId === b.id,
            })),
          ]}
        />
        <Link
          href={staffHref(query.branchId, !query.includeInactive)}
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {query.includeInactive ? "Hide former staff" : "Show former staff"}
        </Link>
      </div>

      {staff.length === 0 ? (
        <EmptyState icon={Users}>
          {canCreate
            ? "No staff yet. Add the people who serve your customers, so they can be booked."
            : "No staff profiles to show."}
        </EmptyState>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {staff.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span
                aria-hidden
                className="flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                style={{ backgroundColor: s.colour ?? "#71717a" }}
              >
                {staffInitials(s.displayName)}
              </span>
              <div className="flex min-w-0 flex-1 basis-48 flex-col">
                <Link href={`/staff/${s.id}`} className="font-medium hover:underline">
                  {s.displayName}
                </Link>
                <span className="truncate text-sm text-muted-foreground">
                  {[
                    s.designation,
                    s.branchIds
                      .map((id) => branchName.get(id))
                      .filter(Boolean)
                      .join(", "),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <span className="text-sm text-muted-foreground">{formatPhone(s.phone)}</span>
              <span className="flex gap-2">
                {!s.isActive && <StatusBadge tone="neutral">Former</StatusBadge>}
                {s.isActive && !s.isBookable && (
                  <StatusBadge tone="neutral">Not bookable</StatusBadge>
                )}
                {s.tenantUserId && <StatusBadge tone="brand">Has login</StatusBadge>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function StaffPage(props: PageProps<"/staff">) {
  return (
    <PageContainer>
      <PageHeader
        title="Staff"
        actions={
          <Suspense>
            <StaffActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Staff searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
