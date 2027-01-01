import { History } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { formatMoney, formatQuantity } from "@/modules/core";
import { getBusinessCurrency } from "@/modules/core/server";
import { listStockLedgerQuerySchema, txnTypeLabel } from "@/modules/inventory";
import { listStockLedger, listWarehouses } from "@/modules/inventory/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { dateTimeFormatter, inventoryUnavailable } from "../_lib/access";

export const metadata: Metadata = { title: "Stock ledger" };

const text = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

async function Ledger({
  searchParams,
}: {
  searchParams: PageProps<"/stock/ledger">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/stock/ledger");
  const unavailable = inventoryUnavailable(ctx, "inventory.stock.view");
  if (unavailable) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable}
      </p>
    );
  }
  const params = await searchParams;
  const parsed = listStockLedgerQuerySchema.safeParse({
    warehouseId: text(params.warehouseId),
    variantId: text(params.variantId),
    before: text(params.before),
  });
  const query = parsed.success ? parsed.data : listStockLedgerQuerySchema.parse({});
  const [page, warehouses, currency, timeZone] = await Promise.all([
    listStockLedger(ctx.client, ctx.tenant.id, query),
    listWarehouses(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const when = dateTimeFormatter(timeZone);
  const link = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    const merged = {
      warehouseId: query.warehouseId,
      variantId: query.variantId,
      ...changes,
    };
    for (const [key, value] of Object.entries(merged)) if (value) next.set(key, value);
    const qs = next.toString();
    return qs ? `/stock/ledger?${qs}` : "/stock/ledger";
  };
  const itemName = query.variantId ? page.data.find((e) => e.item)?.item : undefined;

  return (
    <div className="flex flex-col gap-4">
      <form action="/stock/ledger" className="flex w-full flex-wrap items-center gap-2">
        {query.variantId && <input type="hidden" name="variantId" value={query.variantId} />}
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
                {w.name}
              </option>
            ))}
          </select>
        )}
        {warehouses.length > 1 && (
          <Button type="submit" variant="outline">
            Show
          </Button>
        )}
        {query.variantId && (
          <p className="text-sm">
            Showing{" "}
            <span className="font-medium">
              {itemName
                ? `${itemName.productName}${itemName.variantLabel ? ` · ${itemName.variantLabel}` : ""}`
                : "one item"}
            </span>{" "}
            <Link href={link({ variantId: undefined })} className="text-link hover:underline">
              Show every item
            </Link>
          </p>
        )}
      </form>

      {page.data.length === 0 ? (
        <EmptyState icon={History}>
          {query.before ? "No older movements." : "No stock movements yet."}
        </EmptyState>
      ) : (
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Item</TableHead>
                <TableHead>Warehouse</TableHead>
                <TableHead>Movement</TableHead>
                <TableHead className="text-right">In</TableHead>
                <TableHead className="text-right">Out</TableHead>
                <TableHead className="text-right">Balance</TableHead>
                <TableHead className="text-right">Cost each</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.data.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="whitespace-nowrap">{when(e.occurredAt)}</TableCell>
                  <TableCell>
                    {e.item ? (
                      <Link
                        href={link({ variantId: e.variantId, before: undefined })}
                        className="hover:underline"
                      >
                        {e.item.productName}
                        {e.item.variantLabel && ` · ${e.item.variantLabel}`}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">Removed product</span>
                    )}
                    {e.note && (
                      <span className="block text-xs text-muted-foreground">{e.note}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {e.warehouseName ?? (
                      <span className="text-muted-foreground">Removed warehouse</span>
                    )}
                  </TableCell>
                  <TableCell>{txnTypeLabel(e.txnType)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {e.qtyIn > 0 ? formatQuantity(e.qtyIn) : ""}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {e.qtyOut > 0 ? formatQuantity(e.qtyOut) : ""}
                  </TableCell>
                  <TableCell
                    className={`text-right tabular-nums ${e.balanceAfter < 0 ? "text-destructive" : ""}`}
                  >
                    {formatQuantity(e.balanceAfter)} {e.item?.unit ?? ""}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMoney(e.unitCost, currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <div className="flex gap-2">
        {query.before && (
          <Button asChild size="sm" variant="outline">
            <Link href={link({ before: undefined })}>Newest</Link>
          </Button>
        )}
        {page.nextBefore !== null && (
          <Button asChild size="sm" variant="outline">
            <Link href={link({ before: String(page.nextBefore) })}>Older movements</Link>
          </Button>
        )}
      </div>
    </div>
  );
}

export default function StockLedgerPage(props: PageProps<"/stock/ledger">) {
  return (
    <PageContainer>
      <PageHeader
        title="Stock ledger"
        description="Every stock movement, newest first, with the balance after it."
        breadcrumbs={[{ label: "Stock", href: "/stock" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <Ledger searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
