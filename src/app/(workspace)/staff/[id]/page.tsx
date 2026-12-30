import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { LinkTable, type LinkRow } from "@/app/(workspace)/_components/link-table";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { isAppError } from "@/lib/errors";
import { canDecideLeave, todayIn } from "@/modules/appointments";
import {
  getBusinessTimeZone,
  getSchedule,
  listBreaks,
  listLeave,
  listStaffServices,
} from "@/modules/appointments/server";
import { priceAtBranch } from "@/modules/core";
import {
  getBusinessCurrency,
  getStaff,
  listServiceCategories,
  listServices,
  type StaffMember,
} from "@/modules/core/server";
import { listBranches, type RequestContext } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { branchChoices, loginChoices } from "../_lib/choices";
import {
  addBreakAction,
  removeBreakAction,
  requestLeaveAction,
  saveScheduleAction,
  saveStaffServicesAction,
  setLeaveStatusAction,
} from "../actions";
import { StaffForm } from "../staff-form";
import { StaffStatus } from "./staff-status";
import { TimeOff } from "./time-off";
import { WeeklySchedule } from "./weekly-schedule";

export const metadata: Metadata = { title: "Staff member" };

/** Working hours, breaks and leave (Task 7.2), when appointments is on. */
async function StaffAvailability({
  ctx,
  staff,
  canEdit,
  inScope,
}: {
  ctx: RequestContext;
  staff: StaffMember;
  canEdit: boolean;
  inScope: boolean;
}) {
  const showLeave = ctx.permissions.has("core.staff_leave.view");
  const timeZone = await getBusinessTimeZone(ctx.client, ctx.tenant.id);
  const today = todayIn(timeZone);
  const [schedule, branches, breaks, leave] = await Promise.all([
    getSchedule(ctx.client, ctx.tenant.id, staff.id),
    listBranches(ctx.client, ctx.tenant.id),
    listBreaks(ctx.client, ctx.tenant.id, staff.id, { from: today }),
    showLeave
      ? listLeave(ctx.client, ctx.tenant.id, {
          staffId: staff.id,
          status: ["requested", "approved"],
          from: today,
        })
      : Promise.resolve([]),
  ]);
  const theirBranches = branches
    .filter((b) => staff.branchIds.includes(b.id))
    .map((b) => ({ id: b.id, name: b.name, hours: b.workingHours }));
  const active = ctx.tenant.status === "active";
  const editable = canEdit && staff.isActive;
  const isOwn = staff.tenantUserId !== null && staff.tenantUserId === ctx.membership.id;
  const canDecide = active && canDecideLeave(ctx, staff);
  const canRequest =
    active &&
    staff.isActive &&
    ctx.permissions.has("core.staff_leave.create") &&
    (isOwn || inScope);
  const version = JSON.stringify(schedule);

  return (
    <>
      <SectionCard
        title="Working hours"
        description={
          <>When they can be booked each week. Times are the branch&apos;s local time.</>
        }
      >
        <WeeklySchedule
          key={version}
          branches={theirBranches}
          initial={schedule}
          disabled={!editable}
          onSave={saveScheduleAction.bind(null, staff.id)}
        />
      </SectionCard>
      <SectionCard title="Time off" description="Leave and one-off blocked hours, from today.">
        <TimeOff
          staffId={staff.id}
          today={today}
          showLeave={showLeave}
          leave={leave.map((l) => ({ leave: l, canDecide, isOwn }))}
          breaks={breaks}
          canRequest={canRequest}
          canApprove={canDecide}
          canEditBreaks={editable}
          requestLeave={requestLeaveAction}
          setLeaveStatus={setLeaveStatusAction}
          addBreak={addBreakAction}
          removeBreak={removeBreakAction}
        />
      </SectionCard>
    </>
  );
}

/** The services this person performs (Task 7.1), when appointments is on. */
async function StaffServices({
  ctx,
  staff,
  branchNames,
  canEdit,
}: {
  ctx: RequestContext;
  staff: StaffMember;
  branchNames: Map<string, string>;
  canEdit: boolean;
}) {
  const [services, categories, links, currency] = await Promise.all([
    listServices(ctx.client, ctx.tenant.id),
    listServiceCategories(ctx.client, ctx.tenant.id),
    listStaffServices(ctx.client, ctx.tenant.id, staff.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
  // One branch: show that branch's price, and say if it doesn't offer the service.
  const onlyBranch = staff.branchIds.length === 1 ? staff.branchIds[0] : null;
  const rows: LinkRow[] = services.map((s) => {
    const branchPrice = onlyBranch ? priceAtBranch(s, onlyBranch) : s.price;
    const notOffered =
      onlyBranch && branchPrice === null
        ? `not offered at ${branchNames.get(onlyBranch) ?? "their branch"}`
        : null;
    return {
      id: s.id,
      label: s.name,
      detail:
        [s.categoryId ? categoryNames.get(s.categoryId) : null, notOffered]
          .filter(Boolean)
          .join(" · ") || undefined,
      defaultDuration: s.durationMin,
      defaultPrice: branchPrice ?? s.price,
    };
  });
  const initial = links.map((l) => ({
    id: l.serviceId,
    durationOverride: l.durationOverride,
    priceOverride: l.priceOverride,
  }));
  const version = initial.map((l) => `${l.id}:${l.durationOverride}:${l.priceOverride}`).join();

  return (
    <SectionCard
      title="Services"
      description={
        staff.isActive
          ? "What they can be booked for. Give a duration or price only where theirs differs."
          : "Former staff can't be booked. Reactivate them to change their services."
      }
    >
      <LinkTable
        key={version}
        rows={rows}
        initial={initial}
        currency={currency}
        disabled={!canEdit || !staff.isActive}
        noun="services"
        onSave={saveStaffServicesAction.bind(null, staff.id)}
      />
    </SectionCard>
  );
}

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
  const showServices =
    ctx.enabledModules.has("appointments") && ctx.permissions.has("core.service.view");

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {staff.displayName}
            {!staff.isActive && <StatusBadge tone="neutral">Former staff</StatusBadge>}
          </span>
        }
        breadcrumbs={[{ label: "Staff", href: "/staff" }]}
        actions={
          canChangeStatus && (
            <StaffStatus id={staff.id} name={staff.displayName} isActive={staff.isActive} />
          )
        }
      />
      {created && (
        <p role="status" className="text-sm text-success">
          Staff member added.
          {ctx.enabledModules.has("appointments") && " Set their working hours and services below."}
        </p>
      )}
      {!canEdit && active && ctx.permissions.has("core.staff.update") && (
        <p className="rounded-xl border bg-card p-3 text-sm text-muted-foreground">
          This person also works at branches you don&apos;t manage, so only an admin can change
          their profile.
        </p>
      )}
      <SectionCard title="Profile">
        <StaffForm staff={staff} branches={branches} logins={logins} disabled={!canEdit} />
      </SectionCard>
      {showServices && (
        <StaffServices
          ctx={ctx}
          staff={staff}
          branchNames={new Map(branches.map((b) => [b.id, b.name]))}
          canEdit={canEdit}
        />
      )}
      {ctx.enabledModules.has("appointments") && (
        <StaffAvailability ctx={ctx} staff={staff} canEdit={canEdit} inScope={inScope} />
      )}
    </>
  );
}

export default function StaffMemberPage(props: PageProps<"/staff/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <StaffDetails {...props} />
      </Suspense>
    </PageContainer>
  );
}
