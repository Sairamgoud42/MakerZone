import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { listServices } from "@/modules/core/server";
import { listResources } from "@/modules/appointments/server";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { ResourceManager } from "./resource-manager";

export const metadata: Metadata = { title: "Rooms & equipment" };

/** Rooms, chairs and machines a booking can need (Task 7.3). */
async function Resources() {
  const ctx = await requireWorkspacePage("/resources");
  if (
    !ctx.enabledModules.has("appointments") ||
    !ctx.permissions.has("appointments.booking_policy.view")
  ) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to rooms and equipment.
      </p>
    );
  }
  const [resources, branches, services] = await Promise.all([
    listResources(ctx.client, ctx.tenant.id, { includeInactive: true }),
    listBranches(ctx.client, ctx.tenant.id, { includeInactive: true }),
    ctx.permissions.has("core.service.view") ? listServices(ctx.client, ctx.tenant.id) : [],
  ]);
  const { allBranches, branchIds } = ctx.membership;
  const canManage =
    ctx.tenant.status === "active" && ctx.permissions.has("appointments.booking_policy.manage");

  return (
    <ResourceManager
      resources={resources}
      branches={branches.map((b) => ({
        id: b.id,
        name: b.name,
        isActive: b.isActive,
        inScope: allBranches || branchIds.includes(b.id),
      }))}
      services={services.map((s) => ({ id: s.id, name: s.name }))}
      canManage={canManage}
    />
  );
}

export default function ResourcesPage() {
  return (
    <PageContainer>
      <PageHeader
        title={<>Rooms &amp; equipment</>}
        description="Rooms, chairs and machines that only one booking can use at a time. Tick the services that need one: a booking for them then takes one of the ticked ones at that branch."
      />
      <Suspense fallback={<CardSkeleton />}>
        <Resources />
      </Suspense>
    </PageContainer>
  );
}
