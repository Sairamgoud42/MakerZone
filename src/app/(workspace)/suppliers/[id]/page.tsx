import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { isAppError } from "@/lib/errors";
import { getSupplier } from "@/modules/inventory/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { inventoryUnavailable } from "../../stock/_lib/access";
import { SupplierForm } from "../supplier-form";
import { DeleteSupplier } from "./delete-supplier";

export const metadata: Metadata = { title: "Supplier" };

async function SupplierDetails({ params, searchParams }: PageProps<"/suppliers/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/suppliers/${id}`);
  const unavailable = inventoryUnavailable(ctx, "inventory.purchase_order.view");
  if (unavailable) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable}
      </p>
    );
  }
  if (!z.uuid().safeParse(id).success) notFound();
  let supplier;
  try {
    supplier = await getSupplier(ctx.client, ctx.tenant.id, id);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  const active = ctx.tenant.status === "active";
  const canEdit = active && ctx.permissions.has("inventory.purchase_order.update");
  const canDelete = active && ctx.permissions.has("inventory.purchase_order.delete");
  const created = (await searchParams).created === "1";

  return (
    <>
      <PageHeader
        title={supplier.name}
        description={supplier.isActive ? supplier.code : `${supplier.code} · Inactive`}
        breadcrumbs={[{ label: "Suppliers", href: "/suppliers" }]}
        actions={canDelete && <DeleteSupplier id={supplier.id} name={supplier.name} />}
      />
      {created && (
        <p role="status" className="text-sm text-success">
          Supplier added.
        </p>
      )}
      <SectionCard title="Details">
        <SupplierForm supplier={supplier} readOnly={!canEdit} />
      </SectionCard>
    </>
  );
}

export default function SupplierPage(props: PageProps<"/suppliers/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <SupplierDetails {...props} />
      </Suspense>
    </PageContainer>
  );
}
