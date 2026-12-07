import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { canDecideLeave, todayIn, type StaffLeave } from "@/modules/appointments";
import { getBusinessTimeZone, listLeave } from "@/modules/appointments/server";
import { listStaff } from "@/modules/core/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { setLeaveStatusAction } from "../actions";
import { LeaveList, type LeaveItem } from "../leave-list";

export const metadata: Metadata = { title: "Leave" };

/** Requests awaiting a decision and upcoming approved leave, across the business (Task 7.2). */
async function Leave() {
  const ctx = await requireWorkspacePage("/staff/leave");
  if (!ctx.enabledModules.has("appointments") || !ctx.permissions.has("core.staff_leave.view")) {
    notFound();
  }
  const today = todayIn(await getBusinessTimeZone(ctx.client, ctx.tenant.id));
  const [requests, upcoming, staff] = await Promise.all([
    listLeave(ctx.client, ctx.tenant.id, { status: ["requested"], from: today }),
    listLeave(ctx.client, ctx.tenant.id, { status: ["approved"], from: today }),
    listStaff(ctx.client, ctx.tenant.id, { includeInactive: true }),
  ]);
  const byId = new Map(staff.map((s) => [s.id, s]));
  const active = ctx.tenant.status === "active";
  const items = (list: StaffLeave[]): LeaveItem[] =>
    list.map((leave) => {
      const person = byId.get(leave.staffId);
      return {
        leave,
        staffName: person?.displayName ?? "Staff member",
        canDecide: active && person !== undefined && canDecideLeave(ctx, person),
        isOwn: person?.tenantUserId === ctx.membership.id,
      };
    });

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Awaiting approval</h2>
          </CardTitle>
          <CardDescription>Requests that haven&apos;t ended yet.</CardDescription>
        </CardHeader>
        <CardContent>
          <LeaveList
            items={items(requests)}
            empty="No requests waiting."
            onSetStatus={setLeaveStatusAction}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Upcoming leave</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <LeaveList
            items={items(upcoming)}
            empty="No approved leave ahead."
            onSetStatus={setLeaveStatusAction}
          />
        </CardContent>
      </Card>
    </>
  );
}

export default function LeavePage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/staff" className="text-sm text-muted-foreground hover:text-foreground">
        ← Staff
      </Link>
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Leave</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Leave />
      </Suspense>
    </div>
  );
}
