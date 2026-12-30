import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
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
    <PageContainer>
      <PageHeader title="Add a service" breadcrumbs={[{ label: "Services", href: "/services" }]} />
      <Suspense fallback={<CardSkeleton />}>
        <NewService />
      </Suspense>
    </PageContainer>
  );
}
