import type { Metadata } from "next";
import { Suspense } from "react";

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
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">
          Rooms &amp; equipment
        </h1>
        <p className="text-sm text-muted-foreground">
          Rooms, chairs and machines that only one booking can use at a time. Tick the services that
          need one: a booking for them then takes one of the ticked ones at that branch.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Resources />
      </Suspense>
    </div>
  );
}
