import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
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
    <PageContainer>
      <PageHeader
        help="booking"
        title="Booking rules"
        description="How far ahead customers can book online, until when they can cancel or move a booking, when they are sent a reminder and whether they pay a deposit. A booking keeps the rules it was made under, except the reminder: a new reminder time applies to upcoming bookings too."
      />
      <Suspense fallback={<CardSkeleton />}>
        <Rules />
      </Suspense>
    </PageContainer>
  );
}
