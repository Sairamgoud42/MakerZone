import type { Metadata } from "next";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { groupSlotsByTime, slotTime, slotsQuerySchema, todayIn } from "@/modules/appointments";
import { findSlots, getBranchTimeZone, listResources } from "@/modules/appointments/server";
import { listServices, listStaff } from "@/modules/core/server";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";

export const metadata: Metadata = { title: "Find a time" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** Free start times for a service at a branch on a day (FR-APT-07, Task 7.5). */
async function FindATime({
  searchParams,
}: {
  searchParams: PageProps<"/availability">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/availability");
  if (
    !ctx.enabledModules.has("appointments") ||
    !ctx.permissions.has("appointments.appointment.view") ||
    !ctx.permissions.has("core.service.view")
  ) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to bookings.
      </p>
    );
  }
  const { allBranches, branchIds } = ctx.membership;
  const [branches, services, params] = await Promise.all([
    listBranches(ctx.client, ctx.tenant.id),
    listServices(ctx.client, ctx.tenant.id),
    searchParams,
  ]);
  const myBranches = branches.filter((b) => allBranches || branchIds.includes(b.id));
  const branchId = one(params.branchId) ?? myBranches[0]?.id ?? "";
  const [staff, timeZone] = await Promise.all([
    ctx.permissions.has("core.staff.view") && branchId
      ? listStaff(ctx.client, ctx.tenant.id, { branchId, includeInactive: false }).then((all) =>
          all.filter((s) => s.isBookable),
        )
      : Promise.resolve([]),
    branchId
      ? getBranchTimeZone(ctx.client, ctx.tenant.id, branchId).catch(() => "Asia/Kolkata")
      : Promise.resolve("Asia/Kolkata"),
  ]);
  const date = one(params.date) ?? todayIn(timeZone);
  const serviceId = one(params.serviceId) ?? "";
  const staffId = one(params.staffId) ?? "";

  const parsed = slotsQuerySchema.safeParse({ branchId, serviceId, date, staffId });
  const searched = parsed.success && myBranches.some((b) => b.id === branchId);
  const [slots, resources] = searched
    ? await Promise.all([
        findSlots(ctx.client, ctx.tenant.id, parsed.data),
        listResources(ctx.client, ctx.tenant.id, { branchId, includeInactive: true }),
      ])
    : [[], []];
  const staffName = new Map(staff.map((s) => [s.id, s.displayName]));
  const resourceName = new Map(resources.map((r) => [r.id, r.name]));
  const groups = groupSlotsByTime(slots);

  return (
    <div className="flex flex-col gap-6">
      <form
        action="/availability"
        className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4"
      >
        {myBranches.length > 1 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="find-branch">Branch</Label>
            <NativeSelect id="find-branch" name="branchId" defaultValue={branchId}>
              {myBranches.map((b) => (
                <NativeSelectOption key={b.id} value={b.id}>
                  {b.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        )}
        {myBranches.length === 1 && <input type="hidden" name="branchId" value={branchId} />}
        <div className="flex flex-col gap-1">
          <Label htmlFor="find-service">Service</Label>
          <NativeSelect id="find-service" name="serviceId" required defaultValue={serviceId}>
            <NativeSelectOption value="" disabled>
              Choose a service
            </NativeSelectOption>
            {services.map((s) => (
              <NativeSelectOption key={s.id} value={s.id}>
                {s.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        {staff.length > 0 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="find-staff">With</Label>
            <NativeSelect id="find-staff" name="staffId" defaultValue={staffId}>
              <NativeSelectOption value="">Anyone</NativeSelectOption>
              {staff.map((s) => (
                <NativeSelectOption key={s.id} value={s.id}>
                  {s.displayName}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor="find-date">Day</Label>
          <Input id="find-date" name="date" type="date" required defaultValue={date} />
        </div>
        <Button type="submit">Find times</Button>
      </form>

      {!searched ? (
        <p className="text-sm text-muted-foreground">
          Choose a service and a day to see the free start times.
        </p>
      ) : groups.length === 0 ? (
        <EmptyState>
          No free times that day. Check who performs the service, their working hours, leave and
          holidays.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            {groups.length} start time{groups.length === 1 ? "" : "s"} ({timeZone}).
          </p>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {groups.map((g) => (
              <li key={g.localStart} className="rounded-lg border bg-card px-3 py-2 text-sm">
                <span className="font-medium tabular-nums">{slotTime(g.localStart)}</span>
                <span className="text-muted-foreground">
                  {" · "}
                  {g.slots
                    .map((s) => {
                      const who = staffName.get(s.staffId) ?? "Staff";
                      const where = s.resourceId ? resourceName.get(s.resourceId) : undefined;
                      return where ? `${who} (${where})` : who;
                    })
                    .join(", ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function AvailabilityPage({ searchParams }: PageProps<"/availability">) {
  return (
    <PageContainer>
      <PageHeader
        title="Find a time"
        description="Free start times for a service, from working hours, breaks, leave, holidays, rooms and the booking rules."
      />
      <Suspense fallback={<CardSkeleton />}>
        <FindATime searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}
