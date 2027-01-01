import { Boxes, History, PackagePlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney, formatQuantity } from "@/modules/core";
import { getBusinessCurrency } from "@/modules/core/server";
import { listStockQuerySchema } from "@/modules/inventory";
import { STOCK_LIST_LIMIT, listStock, listWarehouses } from "@/modules/inventory/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { canAtBranch, inventoryUnavailable } from "./_lib/access";

export const metadata: Metadata = { title: "Stock" };

const text = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** The ledger, and counting opening stock. */
async function StockActions() {
  const ctx = await requireWorkspacePage("/stock");
  if (inventoryUnavailable(ctx, "inventory.stock.view")) return null;
  const warehouses = await listWarehouses(ctx.client, ctx.tenant.id);
  const canCount = warehouses.some((w) => canAtBranch(ctx, "inventory.stock.create", w.branchId));
  return (
    <>
      <Button asChild size="sm" variant="outline">
        <Link href="/stock/ledger">
          <History aria-hidden />
          Stock ledger
        </Link>
      </Button>
      {canCount && (
        <Button asChild size="sm">
          <Link href="/stock/opening">
            <PackagePlus aria-hidden />
            Opening stock
          </Link>
        </Button>
      )}
    </>
  );
}

async function Stock({ searchParams }: { searchParams: PageProps<"/stock">["searchParams"] }) {
  const ctx = await requireWorkspacePage("/stock");
  const unavailable = inventoryUnavailable(ctx, "inventory.stock.view");
  if (unavailable) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable}
      </p>
    );
  }
  const params = await searchParams;
  const parsed = listStockQuerySchema.safeParse({
    warehouseId: text(params.warehouseId),
    q: text(params.q),
    low: text(params.low),
  });
  const query = parsed.success ? parsed.data : {};
  const [rows, warehouses, currency] = await Promise.all([
    listStock(ctx.client, ctx.tenant.id, query),
    listWarehouses(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  const filtered = Boolean(query.warehouseId || query.q || query.low);

  if (warehouses.length === 0) {
    return (
      <EmptyState
        icon={Boxes}
        action={
          ctx.permissions.has("inventory.warehouse.create") ? (
            <Button asChild size="sm">
              <Link href="/warehouses">Add a warehouse</Link>
            </Button>
          ) : undefined
        }
      >
        Stock is kept in warehouses. Add a warehouse for each place you keep stock, then count what
        is there as opening stock.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {params.recorded && (
        <p role="status" className="rounded-xl border bg-card p-3 text-sm">
          Opening stock recorded for {text(params.recorded)}{" "}
          {text(params.recorded) === "1" ? "item" : "items"}.
        </p>
      )}
      <form action="/stock" role="search" className="flex w-full flex-wrap items-center gap-2">
        <div className="min-w-48 flex-1 sm:max-w-sm">
          <SearchInput
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="Name, SKU or barcode"
            aria-label="Find an item"
          />
        </div>
        {warehouses.length > 1 && (
          <select
            name="warehouseId"
            defaultValue={query.warehouseId ?? ""}
            aria-label="Warehouse"
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            <option value="">All warehouses</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.branchName && warehouses.some((o) => o.branchId !== w.branchId)
                  ? `${w.branchName} › ${w.name}`
                  : w.name}
              </option>
            ))}
          </select>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="low"
            value="true"
            defaultChecked={query.low === true}
            className="size-4 accent-primary"
          />
          Low stock only
        </label>
        <Button type="submit" variant="outline">
          Show
        </Button>
      </form>

      {rows.length === 0 ? (
        <EmptyState icon={Boxes}>
          {filtered
            ? "Nothing matches."
            : "No stock yet. Count what each warehouse holds as opening stock."}
        </EmptyState>
      ) : (
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead>Warehouse</TableHead>
                <TableHead className="text-right">On hand</TableHead>
                <TableHead className="text-right">Average cost</TableHead>
                <TableHead className="text-right">Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={`${r.variantId}:${r.warehouseId}`}>
                  <TableCell>
                    <Link
                      href={`/stock/ledger?variantId=${r.variantId}&warehouseId=${r.warehouseId}`}
                      className="font-medium hover:underline"
                    >
                      {r.productName}
                      {r.variantLabel && ` · ${r.variantLabel}`}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {[r.brand, r.sku].filter(Boolean).join(" · ")}
                    </span>
                  </TableCell>
                  <TableCell>{r.warehouseName}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    <span className={r.qtyOnHand < 0 ? "text-destructive" : undefined}>
                      {formatQuantity(r.qtyOnHand)} {r.unit}
                    </span>
                    {r.low && (
                      <Badge variant="destructive" className="ml-2">
                        Low
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMoney(r.avgCost, currency)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMoney(r.value, currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={4}>
                  {rows.length.toLocaleString("en-IN")} {rows.length === 1 ? "line" : "lines"}
                  {rows.length >= STOCK_LIST_LIMIT && " (the first ones: search to narrow)"}
                </TableCell>
                <TableCell className="text-right font-medium tabular-nums">
                  {formatMoney(total, currency)}
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      )}
    </div>
  );
}

export default function StockPage(props: PageProps<"/stock">) {
  return (
    <PageContainer>
      <PageHeader
        title="Stock"
        description="What each warehouse holds, and what it is worth at its average cost."
        actions={
          <Suspense>
            <StockActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Stock searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
