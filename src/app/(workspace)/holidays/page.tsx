import type { Metadata } from "next";
import { Suspense } from "react";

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
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Holidays</h1>
        <p className="text-sm text-muted-foreground">
          Days you&apos;re closed. Nobody can be booked then, whatever their working hours.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Holidays />
      </Suspense>
    </div>
  );
}
