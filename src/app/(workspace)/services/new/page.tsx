import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { listServiceCategories } from "@/modules/core/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { branchOptions, catalogAccess, currencySymbol, taxOptions } from "../_lib/page-data";
import { ServiceForm } from "../service-form";

export const metadata: Metadata = { title: "Add a service" };

async function NewService() {
  const ctx = await requireWorkspacePage("/services/new");
  const access = catalogAccess(ctx);
  if (!access.canCreate) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        Only people who manage every branch can add services.
      </p>
    );
  }
  const [{ branches, currency }, categories, tax] = await Promise.all([
    branchOptions(ctx, access),
    listServiceCategories(ctx.client, ctx.tenant.id),
    taxOptions(ctx),
  ]);
  return (
    <Card>
      <CardContent className="pt-6">
        <ServiceForm
          service={null}
          categories={categories}
          branches={branches}
          taxRates={tax.taxRates}
          pricesIncludeTax={tax.pricesIncludeTax}
          currencySymbol={currencySymbol(currency)}
          mode="full"
        />
      </CardContent>
    </Card>
  );
}

export default function NewServicePage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/services" className="text-sm text-muted-foreground hover:text-foreground">
        ← Services
      </Link>
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Add a service</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <NewService />
      </Suspense>
    </div>
  );
}
