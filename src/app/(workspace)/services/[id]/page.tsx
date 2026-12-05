import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { LinkTable, type LinkRow } from "@/app/(workspace)/_components/link-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { isAppError } from "@/lib/errors";
import { listServiceStaff } from "@/modules/appointments/server";
import { priceAtBranch } from "@/modules/core";
import { getService, listServiceCategories, listStaff, type Service } from "@/modules/core/server";
import { listBranches, type RequestContext } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { saveServiceStaffAction } from "../actions";
import { branchOptions, catalogAccess, currencySymbol, taxOptions } from "../_lib/page-data";
import { ServiceForm } from "../service-form";
import { DeleteService } from "./delete-service";

export const metadata: Metadata = { title: "Service" };

/**
 * Who performs the service (Task 7.1): active staff, plus former staff still
 * linked (so they can be removed). Staff who also work at branches the caller
 * doesn't manage are shown but locked; the database checks that too.
 */
async function ServiceStaff({
  ctx,
  service,
  currency,
}: {
  ctx: RequestContext;
  service: Service;
  currency: string;
}) {
  const [staff, links, branches] = await Promise.all([
    listStaff(ctx.client, ctx.tenant.id, { includeInactive: true }),
    listServiceStaff(ctx.client, ctx.tenant.id, service.id),
    listBranches(ctx.client, ctx.tenant.id),
  ]);
  const linked = new Set(links.map((l) => l.staffId));
  const branchNames = new Map(branches.map((b) => [b.id, b.name]));
  const { allBranches, branchIds } = ctx.membership;
  const canEdit = ctx.tenant.status === "active" && ctx.permissions.has("core.staff.update");

  const rows: LinkRow[] = staff
    .filter((s) => s.isActive || linked.has(s.id))
    .map((s) => {
      const onlyBranch = s.branchIds.length === 1 ? s.branchIds[0] : null;
      const branchPrice = onlyBranch ? priceAtBranch(service, onlyBranch) : service.price;
      return {
        id: s.id,
        label: s.displayName,
        detail:
          [
            s.isActive ? s.designation : "former staff",
            s.branchIds
              .map((b) => branchNames.get(b))
              .filter(Boolean)
              .join(", ") || null,
            onlyBranch && branchPrice === null ? "branch doesn't offer this service" : null,
          ]
            .filter(Boolean)
            .join(" · ") || undefined,
        defaultDuration: service.durationMin,
        defaultPrice: branchPrice ?? service.price,
        locked: !allBranches && !s.branchIds.every((b) => branchIds.includes(b)),
      };
    });
  const initial = links.map((l) => ({
    id: l.staffId,
    durationOverride: l.durationOverride,
    priceOverride: l.priceOverride,
  }));
  const version = initial.map((l) => `${l.id}:${l.durationOverride}:${l.priceOverride}`).join();

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Performed by</h2>
        </CardTitle>
        <CardDescription>
          Who can be booked for this service. Give a duration or price only where someone&apos;s
          differs.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <LinkTable
          key={version}
          rows={rows}
          initial={initial}
          currency={currency}
          disabled={!canEdit}
          noun="staff"
          onSave={saveServiceStaffAction.bind(null, service.id)}
        />
      </CardContent>
    </Card>
  );
}

async function ServiceDetails({ params, searchParams }: PageProps<"/services/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/services/${id}`);
  if (!ctx.permissions.has("core.service.view") || !z.uuid().safeParse(id).success) notFound();

  let service;
  try {
    service = await getService(ctx.client, ctx.tenant.id, id);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  const access = catalogAccess(ctx);
  const [{ branches, currency }, categories, tax] = await Promise.all([
    branchOptions(ctx, access),
    listServiceCategories(ctx.client, ctx.tenant.id),
    taxOptions(ctx, service.taxRateId),
  ]);
  const mode = access.full ? "full" : access.branchesOnly ? "branchesOnly" : "readOnly";
  const created = (await searchParams).created === "1";

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{service.name}</h1>
        {access.canDelete && <DeleteService id={service.id} name={service.name} />}
      </div>
      {created && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          Service added.
        </p>
      )}
      {mode === "branchesOnly" && (
        <p className="rounded-lg border p-3 text-sm text-muted-foreground">
          You can choose whether your branch offers this service, and at what price. The rest of the
          catalogue is managed by an admin.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Details</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ServiceForm
            service={service}
            categories={categories}
            branches={branches}
            taxRates={tax.taxRates}
            pricesIncludeTax={tax.pricesIncludeTax}
            currencySymbol={currencySymbol(currency)}
            mode={mode}
          />
        </CardContent>
      </Card>
      {ctx.enabledModules.has("appointments") && ctx.permissions.has("core.staff.view") && (
        <ServiceStaff ctx={ctx} service={service} currency={currency} />
      )}
    </>
  );
}

export default function ServicePage(props: PageProps<"/services/[id]">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/services" className="text-sm text-muted-foreground hover:text-foreground">
        ← Services
      </Link>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <ServiceDetails {...props} />
      </Suspense>
    </div>
  );
}
