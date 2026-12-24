import type { Metadata } from "next";
import { Suspense } from "react";

import { effectiveBookingPolicy } from "@/modules/appointments";
import { listBookingPolicies } from "@/modules/appointments/server";
import { hasPaymentAccount } from "@/modules/core/server";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { clearBookingPolicyAction, saveBookingPolicyAction } from "./actions";
import { BookingRules } from "./booking-rules";

export const metadata: Metadata = { title: "Booking rules" };

/** The business's booking rules and each branch's own (FR-APT-12, Task 7.4). */
async function Rules() {
  const ctx = await requireWorkspacePage("/booking-policies");
  if (
    !ctx.enabledModules.has("appointments") ||
    !ctx.permissions.has("appointments.booking_policy.view")
  ) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to booking rules.
      </p>
    );
  }
  const [policies, branches, paymentsConnected] = await Promise.all([
    listBookingPolicies(ctx.client, ctx.tenant.id),
    listBranches(ctx.client, ctx.tenant.id),
    hasPaymentAccount(ctx.tenant.id),
  ]);
  const { allBranches, branchIds } = ctx.membership;
  const canManage =
    ctx.tenant.status === "active" && ctx.permissions.has("appointments.booking_policy.manage");

  return (
    <BookingRules
      business={effectiveBookingPolicy(policies, null)}
      canEditBusiness={canManage && allBranches}
      paymentsConnected={paymentsConnected}
      branches={branches.map((b) => ({
        id: b.id,
        name: b.name,
        own: policies.find((p) => p.branchId === b.id) ?? null,
        canEdit: canManage && (allBranches || branchIds.includes(b.id)),
      }))}
      onSave={saveBookingPolicyAction}
      onClear={clearBookingPolicyAction}
    />
  );
}

export default function BookingPoliciesPage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Booking rules</h1>
        <p className="text-sm text-muted-foreground">
          How far ahead customers can book online, until when they can cancel or move a booking,
          when they are sent a reminder and whether they pay a deposit. A booking keeps the rules it
          was made under, except the reminder: a new reminder time applies to upcoming bookings too.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Rules />
      </Suspense>
    </div>
  );
}
