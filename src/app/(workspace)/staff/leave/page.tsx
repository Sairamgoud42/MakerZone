import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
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
      <SectionCard
        title="Awaiting approval"
        description={<>Requests that haven&apos;t ended yet.</>}
      >
        <LeaveList
          items={items(requests)}
          empty="No requests waiting."
          onSetStatus={setLeaveStatusAction}
        />
      </SectionCard>
      <SectionCard title="Upcoming leave">
        <LeaveList
          items={items(upcoming)}
          empty="No approved leave ahead."
          onSetStatus={setLeaveStatusAction}
        />
      </SectionCard>
    </>
  );
}

export default function LeavePage() {
  return (
    <PageContainer>
      <PageHeader title="Leave" breadcrumbs={[{ label: "Staff", href: "/staff" }]} />
      <Suspense fallback={<CardSkeleton />}>
        <Leave />
      </Suspense>
    </PageContainer>
  );
}
