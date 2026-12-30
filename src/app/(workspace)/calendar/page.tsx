import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { effectiveBookingPolicy, todayIn } from "@/modules/appointments";
import {
  getBusinessTimeZone,
  listBookingPolicies,
  listWorkingHours,
} from "@/modules/appointments/server";
import { getBusinessCurrency, listServices, listStaff } from "@/modules/core/server";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { Calendar } from "./calendar";

export const metadata: Metadata = { title: "Calendar" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** Appointments by staff member or by day, moved by dragging (FR-APT-11, Task 7.7). */
async function CalendarLoader({
  searchParams,
}: {
  searchParams: PageProps<"/calendar">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/calendar");
  const can = (permission: string) => ctx.permissions.has(permission);
  if (!ctx.enabledModules.has("appointments") || !can("appointments.appointment.view")) {
    return <Notice>You don&apos;t have access to the calendar.</Notice>;
  }

  const { allBranches, branchIds } = ctx.membership;
  const [branches, businessZone, policies, services, staff, currency, params] = await Promise.all([
    listBranches(ctx.client, ctx.tenant.id),
    getBusinessTimeZone(ctx.client, ctx.tenant.id).catch(() => "Asia/Kolkata"),
    listBookingPolicies(ctx.client, ctx.tenant.id),
    can("core.service.view") ? listServices(ctx.client, ctx.tenant.id) : [],
    can("core.staff.view") ? listStaff(ctx.client, ctx.tenant.id, { includeInactive: true }) : [],
    getBusinessCurrency(ctx.client, ctx.tenant.id),
    searchParams,
  ]);
  const mine = branches.filter((b) => b.isActive && (allBranches || branchIds.includes(b.id)));
  if (mine.length === 0) {
    return <Notice>You don&apos;t work at a branch yet.</Notice>;
  }
  const hours = await Promise.all(
    mine.map((b) => listWorkingHours(ctx.client, ctx.tenant.id, b.id)),
  );

  const asked = one(params.branchId);
  const branchId = mine.some((b) => b.id === asked)
    ? asked!
    : ctx.branchId && mine.some((b) => b.id === ctx.branchId)
      ? ctx.branchId
      : (mine.find((b) => b.isDefault) ?? mine[0]).id;
  const zone = (id: string) => mine.find((b) => b.id === id)?.timezone ?? businessZone;
  const date = one(params.date);

  return (
    <Calendar
      tenantId={ctx.tenant.id}
      currency={currency}
      branches={mine.map((b, i) => ({
        id: b.id,
        name: b.name,
        timeZone: b.timezone ?? businessZone,
        step: effectiveBookingPolicy(policies, b.id).slotIntervalMin,
        hours: hours[i],
      }))}
      initialBranchId={branchId}
      initialDate={date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayIn(zone(branchId))}
      initialView={one(params.view) === "week" ? "week" : "day"}
      staff={staff.map((s) => ({
        id: s.id,
        name: s.displayName,
        colour: s.colour,
        branchIds: s.branchIds,
        bookable: s.isActive && s.isBookable,
      }))}
      services={services.map((s) => ({
        id: s.id,
        name: s.name,
        durationMin: s.durationMin,
        price: s.price,
        branches: s.branches,
      }))}
      can={{
        create: can("appointments.appointment.create"),
        update: can("appointments.appointment.update"),
        searchCustomers: can("core.customer.view"),
        addCustomers: can("core.customer.create"),
        bill: can("appointments.appointment.update") && can("core.invoice.create"),
        viewInvoices: can("core.invoice.view"),
        useMemberships: ctx.enabledModules.has("salon") && can("core.customer.view"),
        refund: can("core.refund.create"),
      }}
    />
  );
}

export default function CalendarPage({ searchParams }: PageProps<"/calendar">) {
  return (
    <PageContainer width="wide">
      <PageHeader title="Calendar" help="calendar" />
      <Suspense fallback={<CardSkeleton />}>
        <CalendarLoader searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}
