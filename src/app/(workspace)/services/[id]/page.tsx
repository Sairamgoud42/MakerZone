import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { isAppError } from "@/lib/errors";
import { getService, listServiceCategories } from "@/modules/core/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { branchOptions, catalogAccess, currencySymbol, taxOptions } from "../_lib/page-data";
import { ServiceForm } from "../service-form";
import { DeleteService } from "./delete-service";

export const metadata: Metadata = { title: "Service" };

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
