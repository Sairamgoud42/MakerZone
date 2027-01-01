import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { getInventorySettings, listWarehouses } from "@/modules/inventory/server";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { canAtBranch, inventoryUnavailable } from "../stock/_lib/access";
import { StockRules, WarehouseManager, type BranchGroup } from "./warehouse-manager";

export const metadata: Metadata = { title: "Warehouses" };

async function Warehouses() {
  const ctx = await requireWorkspacePage("/warehouses");
  const unavailable = inventoryUnavailable(ctx, "inventory.warehouse.view");
  if (unavailable) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable}
      </p>
    );
  }
  const [warehouses, branches, settings] = await Promise.all([
    listWarehouses(ctx.client, ctx.tenant.id),
    listBranches(ctx.client, ctx.tenant.id),
    getInventorySettings(ctx.client, ctx.tenant.id),
  ]);
  const mine = branches.filter(
    (b) => ctx.membership.allBranches || ctx.membership.branchIds.includes(b.id),
  );
  const groups: BranchGroup[] = mine.map((b) => ({
    id: b.id,
    name: b.name,
    warehouses: warehouses
      .filter((w) => w.branchId === b.id)
      .map((w) => ({
        id: w.id,
        branchId: w.branchId,
        name: w.name,
        code: w.code,
        isDefault: w.isDefault,
        canEdit: canAtBranch(ctx, "inventory.warehouse.update", b.id),
        canDelete: canAtBranch(ctx, "inventory.warehouse.delete", b.id),
      })),
  }));
  return (
    <div className="flex flex-col gap-6">
      <WarehouseManager
        groups={groups}
        addBranches={mine
          .filter((b) => canAtBranch(ctx, "inventory.warehouse.create", b.id))
          .map((b) => ({ id: b.id, name: b.name }))}
      />
      <StockRules
        allowNegativeStock={settings.allowNegativeStock}
        canEdit={
          ctx.tenant.status === "active" &&
          ctx.membership.allBranches &&
          ctx.permissions.has("business_admin.settings.update")
        }
      />
    </div>
  );
}

export default function WarehousesPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Warehouses"
        description="Where each branch keeps its stock. Stock is counted per warehouse."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href="/stock">Stock</Link>
          </Button>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Warehouses />
      </Suspense>
    </PageContainer>
  );
}
