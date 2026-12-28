import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { getBusinessCurrency, listServices } from "@/modules/core/server";
import { listPackages } from "@/modules/salon/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { catalogAccess } from "../_lib/page-data";
import { PackageManager } from "./package-manager";

export const metadata: Metadata = { title: "Packages" };

/** Services sold together at one price (Task 11.1). */
async function Packages() {
  const ctx = await requireWorkspacePage("/services/packages");
  if (!ctx.enabledModules.has("salon") || !ctx.permissions.has("core.service.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to packages. They come with the Salon Management module.
      </p>
    );
  }
  const [packages, services, currency] = await Promise.all([
    listPackages(ctx.client, ctx.tenant.id, { includeInactive: true }),
    listServices(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const access = catalogAccess(ctx);
  return (
    <PackageManager
      packages={packages}
      services={services.map((s) => ({ id: s.id, name: s.name, price: s.price }))}
      currency={currency}
      canCreate={access.canCreate}
      canEdit={access.full}
      canDelete={access.canDelete}
    />
  );
}

export default function PackagesPage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/services" className="text-sm text-muted-foreground hover:text-foreground">
        ← Services
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Packages</h1>
        <p className="text-sm text-muted-foreground">
          Services sold together at one price, billed at once. A branch sells a package when it
          offers every service in it.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Packages />
      </Suspense>
    </div>
  );
}
