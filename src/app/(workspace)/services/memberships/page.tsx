import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { describeTaxRate } from "@/modules/core";
import { getBusinessCurrency, listServices, listTaxRates } from "@/modules/core/server";
import { listMemberships } from "@/modules/salon/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { catalogAccess } from "../_lib/page-data";
import { MembershipManager } from "./membership-manager";

export const metadata: Metadata = { title: "Memberships" };

/** Sessions or a balance paid for now and used later (Task 11.2). */
async function Memberships() {
  const ctx = await requireWorkspacePage("/services/memberships");
  if (!ctx.enabledModules.has("salon") || !ctx.permissions.has("core.service.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to memberships. They come with the Salon Management module.
      </p>
    );
  }
  const [memberships, services, rates, currency] = await Promise.all([
    listMemberships(ctx.client, ctx.tenant.id, { includeInactive: true }),
    listServices(ctx.client, ctx.tenant.id),
    listTaxRates(ctx.client, ctx.tenant.id, { includeInactive: true }),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const access = catalogAccess(ctx);
  // Inactive rates only where a membership still has one.
  const used = new Set(memberships.map((m) => m.taxRateId));
  return (
    <MembershipManager
      memberships={memberships}
      services={services.map((s) => ({ id: s.id, name: s.name, price: s.price }))}
      taxRates={rates
        .filter((r) => r.isActive || used.has(r.id))
        .map((r) => ({
          id: r.id,
          label: `${r.name} (${describeTaxRate(r)})${r.isActive ? "" : " · inactive"}`,
        }))}
      currency={currency}
      canCreate={access.canCreate}
      canEdit={access.full}
      canDelete={access.canDelete}
    />
  );
}

export default function MembershipsPage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/services" className="text-sm text-muted-foreground hover:text-foreground">
        ← Services
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Memberships</h1>
        <p className="text-sm text-muted-foreground">
          Paid for now and used later, until an end date: sessions of a service, or a balance to
          spend. Sell them from New bill; a customer&apos;s page shows what is left.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Memberships />
      </Suspense>
    </div>
  );
}
