import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { todayIn } from "@/modules/appointments";
import { getBusinessTimeZone, listHolidays } from "@/modules/appointments/server";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { HolidayManager } from "./holiday-manager";

export const metadata: Metadata = { title: "Holidays" };

/** Days the business or a branch is closed (FR-APT-06, Task 7.2), this year onwards. */
async function Holidays() {
  const ctx = await requireWorkspacePage("/holidays");
  if (
    !ctx.enabledModules.has("appointments") ||
    !ctx.permissions.has("appointments.booking_policy.view")
  ) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to holidays.
      </p>
    );
  }
  const today = todayIn(await getBusinessTimeZone(ctx.client, ctx.tenant.id));
  const [holidays, branches] = await Promise.all([
    listHolidays(ctx.client, ctx.tenant.id, { from: `${today.slice(0, 4)}-01-01` }),
    listBranches(ctx.client, ctx.tenant.id),
  ]);
  const { allBranches, branchIds } = ctx.membership;
  const canManage =
    ctx.tenant.status === "active" && ctx.permissions.has("appointments.booking_policy.manage");

  return (
    <HolidayManager
      holidays={holidays}
      branches={branches
        .filter((b) => allBranches || branchIds.includes(b.id))
        .map((b) => ({ id: b.id, name: b.name }))}
      allowEveryBranch={allBranches}
      today={today}
      canManage={canManage}
    />
  );
}

export default function HolidaysPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Holidays"
        description={
          <>Days you&apos;re closed. Nobody can be booked then, whatever their working hours.</>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Holidays />
      </Suspense>
    </PageContainer>
  );
}
