import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { inventoryUnavailable } from "../../stock/_lib/access";
import { SupplierForm } from "../supplier-form";

export const metadata: Metadata = { title: "Add a supplier" };

async function NewSupplier() {
  const ctx = await requireWorkspacePage("/suppliers/new");
  const unavailable = inventoryUnavailable(ctx, "inventory.purchase_order.create");
  if (unavailable || ctx.tenant.status !== "active") {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable ?? "You can't add suppliers to this business."}
      </p>
    );
  }
  return (
    <Card>
      <CardContent className="pt-6">
        <SupplierForm supplier={null} />
      </CardContent>
    </Card>
  );
}

export default function NewSupplierPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Add a supplier"
        breadcrumbs={[{ label: "Suppliers", href: "/suppliers" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <NewSupplier />
      </Suspense>
    </PageContainer>
  );
}
