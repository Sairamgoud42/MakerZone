import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { isAppError } from "@/lib/errors";
import { getStaff } from "@/modules/core/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { branchChoices, loginChoices } from "../_lib/choices";
import { StaffForm } from "../staff-form";
import { StaffStatus } from "./staff-status";

export const metadata: Metadata = { title: "Staff member" };

async function StaffDetails({ params, searchParams }: PageProps<"/staff/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/staff/${id}`);
  if (!ctx.permissions.has("core.staff.view") || !z.uuid().safeParse(id).success) notFound();

  let staff;
  try {
    staff = await getStaff(ctx.client, ctx.tenant.id, id);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  const [branches, logins] = await Promise.all([
    branchChoices(ctx),
    loginChoices(ctx, staff.tenantUserId),
  ]);
  // Branch-scoped editors may only change staff who work only in their branches.
  const inScope =
    ctx.membership.allBranches ||
    staff.branchIds.every((b) => ctx.membership.branchIds.includes(b));
  const active = ctx.tenant.status === "active";
  const canEdit = active && inScope && ctx.permissions.has("core.staff.update");
  const canChangeStatus = active && inScope && ctx.permissions.has("core.staff.delete");
  const created = (await searchParams).created === "1";

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">
          {staff.displayName}
          {!staff.isActive && (
            <span className="ml-3 align-middle text-sm font-normal text-muted-foreground">
              Former staff
            </span>
          )}
        </h1>
        {canChangeStatus && (
          <StaffStatus id={staff.id} name={staff.displayName} isActive={staff.isActive} />
        )}
      </div>
      {created && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          Staff member added. Working hours and services come with appointments.
        </p>
      )}
      {!canEdit && active && ctx.permissions.has("core.staff.update") && (
        <p className="rounded-lg border p-3 text-sm text-muted-foreground">
          This person also works at branches you don&apos;t manage, so only an admin can change
          their profile.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Profile</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <StaffForm staff={staff} branches={branches} logins={logins} disabled={!canEdit} />
        </CardContent>
      </Card>
    </>
  );
}

export default function StaffMemberPage(props: PageProps<"/staff/[id]">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/staff" className="text-sm text-muted-foreground hover:text-foreground">
        ← Staff
      </Link>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <StaffDetails {...props} />
      </Suspense>
    </div>
  );
}
