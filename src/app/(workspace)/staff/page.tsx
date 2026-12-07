import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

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
        <nav aria-label="Filter by branch" className="flex flex-wrap items-center gap-2 text-sm">
          <Link
            href={staffHref(undefined, query.includeInactive)}
            aria-current={!query.branchId ? "page" : undefined}
            className="rounded-full border px-3 py-1 aria-[current=page]:bg-muted aria-[current=page]:font-medium"
          >
            All branches
          </Link>
          {branches.length > 1 &&
            branches.map((b) => (
              <Link
                key={b.id}
                href={staffHref(b.id, query.includeInactive)}
                aria-current={query.branchId === b.id ? "page" : undefined}
                className="rounded-full border px-3 py-1 aria-[current=page]:bg-muted aria-[current=page]:font-medium"
              >
                {b.name}
              </Link>
            ))}
        </nav>
        <div className="flex items-center gap-3">
          <Link
            href={staffHref(query.branchId, !query.includeInactive)}
            className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {query.includeInactive ? "Hide former staff" : "Show former staff"}
          </Link>
          {ctx.enabledModules.has("appointments") &&
            ctx.permissions.has("core.staff_leave.view") && (
              <Button asChild size="sm" variant="outline">
                <Link href="/staff/leave">Leave</Link>
              </Button>
            )}
          {canCreate && (
            <Button asChild size="sm">
              <Link href="/staff/new">Add staff member</Link>
            </Button>
          )}
        </div>
      </div>

      {staff.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          {canCreate
            ? "No staff yet. Add the people who serve your customers, so they can be booked."
            : "No staff profiles to show."}
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {staff.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span
                aria-hidden
                className="flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                style={{ backgroundColor: s.colour ?? "#71717a" }}
              >
                {staffInitials(s.displayName)}
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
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
              <span className="flex gap-2 text-xs">
                {!s.isActive && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                    Former
                  </span>
                )}
                {s.isActive && !s.isBookable && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                    Not bookable
                  </span>
                )}
                {s.tenantUserId && (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">
                    Has login
                  </span>
                )}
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
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Staff</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Staff searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
