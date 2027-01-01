import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { isAppError } from "@/lib/errors";
import { formatMoney, formatQuantity } from "@/modules/core";
import { getBusinessCurrency } from "@/modules/core/server";
import {
  getPurchaseOrder,
  listGoodsReceipts,
  type GoodsReceiptSummary,
  type PurchaseOrder,
} from "@/modules/inventory/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { canAtBranch, inventoryUnavailable } from "../../stock/_lib/access";
import { orderFormOptions } from "../_lib/form-options";
import { PurchaseOrderForm } from "../purchase-order-form";
import { StatusBadge, formatDate } from "../status";
import { ApproveOrder, CancelOrder } from "./order-actions";

export const metadata: Metadata = { title: "Purchase order" };

const SUPPLY: Record<string, string> = {
  intra: "Same state: CGST + SGST",
  inter: "Another state: IGST",
};

function OrderView({ order, currency }: { order: PurchaseOrder; currency: string }) {
  const money = (n: number) => formatMoney(n, currency);
  const facts: [string, string][] = [
    [
      "Supplier",
      [order.supplierName ?? "Removed supplier", order.supplierGstin].filter(Boolean).join(" · "),
    ],
    ["Deliver to", [order.branchName, order.warehouseName].filter(Boolean).join(" › ")],
    ["Order date", formatDate(order.orderDate)],
    ["Expected by", order.expectedDate ? formatDate(order.expectedDate) : "Not set"],
    ["GST", order.supply ? SUPPLY[order.supply] : "None (the supplier has no GSTIN)"],
  ];
  if (order.notes) facts.push(["Notes", order.notes]);
  if (order.cancelReason) facts.push(["Why cancelled", order.cancelReason]);
  return (
    <div className="flex flex-col gap-4">
      <SectionCard title="Details">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="whitespace-pre-line">{value}</dd>
            </div>
          ))}
        </dl>
      </SectionCard>
      <SectionCard title="Items">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Item</TableHead>
              <TableHead className="text-right">Ordered</TableHead>
              <TableHead className="text-right">Received</TableHead>
              <TableHead className="text-right">Cost each</TableHead>
              <TableHead className="text-right">GST</TableHead>
              <TableHead className="text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {order.lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell>
                  <span className="font-medium">{l.label}</span>
                  {l.sku && <span className="block text-xs text-muted-foreground">{l.sku}</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatQuantity(l.quantity)} {l.unit ?? ""}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatQuantity(l.qtyReceived)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{money(l.unitCost)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {l.taxRate > 0 ? `${l.taxRate}%` : "None"}
                  {l.cessRate > 0 ? ` + ${l.cessRate}% cess` : ""}
                </TableCell>
                <TableCell className="text-right tabular-nums">{money(l.total)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <dl className="mt-3 ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Subtotal</dt>
          <dd className="text-right tabular-nums">{money(order.subtotal)}</dd>
          {order.cgstTotal > 0 && (
            <>
              <dt className="text-muted-foreground">CGST</dt>
              <dd className="text-right tabular-nums">{money(order.cgstTotal)}</dd>
              <dt className="text-muted-foreground">SGST</dt>
              <dd className="text-right tabular-nums">{money(order.sgstTotal)}</dd>
            </>
          )}
          {order.igstTotal > 0 && (
            <>
              <dt className="text-muted-foreground">IGST</dt>
              <dd className="text-right tabular-nums">{money(order.igstTotal)}</dd>
            </>
          )}
          {order.cessTotal > 0 && (
            <>
              <dt className="text-muted-foreground">Cess</dt>
              <dd className="text-right tabular-nums">{money(order.cessTotal)}</dd>
            </>
          )}
          <dt className="font-medium">Total</dt>
          <dd className="text-right font-medium tabular-nums">{money(order.total)}</dd>
        </dl>
      </SectionCard>
    </div>
  );
}

function Receipts({ receipts, currency }: { receipts: GoodsReceiptSummary[]; currency: string }) {
  return (
    <SectionCard title="Goods received">
      {receipts.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing received against this order yet.</p>
      ) : (
        <ul className="flex flex-col divide-y text-sm">
          {receipts.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Link href={`/goods-receipts/${r.id}`} className="font-medium hover:underline">
                {r.grnNumber}
              </Link>
              <span className="text-muted-foreground">
                {formatDate(r.receivedDate)}
                {r.supplierRef ? ` · ${r.supplierRef}` : ""} · {formatMoney(r.subtotal, currency)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

async function OrderDetails({ params, searchParams }: PageProps<"/purchase-orders/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/purchase-orders/${id}`);
  const unavailable = inventoryUnavailable(ctx, "inventory.purchase_order.view");
  if (unavailable) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable}
      </p>
    );
  }
  if (!z.uuid().safeParse(id).success) notFound();
  let order;
  try {
    order = await getPurchaseOrder(ctx.client, ctx.tenant.id, id);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  const may = (permission: string) => canAtBranch(ctx, permission, order.branchId);
  const draft = order.status === "draft";
  const canEdit = draft && may("inventory.purchase_order.update");
  const canApprove = draft && may("inventory.purchase_order.approve");
  const canCancel =
    (draft || order.status === "approved") &&
    order.lines.every((l) => l.qtyReceived === 0) &&
    may("inventory.purchase_order.delete");
  const receivable = order.status === "approved" || order.status === "partially_received";
  const canReceive = receivable && may("inventory.stock.create");
  const seesReceipts =
    !draft && order.status !== "cancelled" && ctx.permissions.has("inventory.stock.view");
  const created = (await searchParams).created === "1";

  const [currency, options, receipts] = await Promise.all([
    getBusinessCurrency(ctx.client, ctx.tenant.id),
    canEdit ? orderFormOptions(ctx, "inventory.purchase_order.update", order.supplierId) : null,
    seesReceipts
      ? listGoodsReceipts(ctx.client, ctx.tenant.id, {
          purchaseOrderId: order.id,
          page: 1,
          pageSize: 100,
        })
      : null,
  ]);

  return (
    <>
      <PageHeader
        title={order.poNumber}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={order.status} />
            <span>
              {order.supplierName ?? "Removed supplier"} · {formatMoney(order.total, currency)}
            </span>
          </span>
        }
        breadcrumbs={[{ label: "Purchase orders", href: "/purchase-orders" }]}
        actions={
          (canApprove || canCancel || canReceive) && (
            <div className="flex gap-2">
              {canCancel && <CancelOrder id={order.id} number={order.poNumber} />}
              {canApprove && <ApproveOrder id={order.id} />}
              {canReceive && (
                <Button asChild size="sm">
                  <Link href={`/goods-receipts/new?purchaseOrderId=${order.id}`}>
                    Receive goods
                  </Link>
                </Button>
              )}
            </div>
          )
        }
      />
      {created && (
        <p role="status" className="text-sm text-success">
          Purchase order {order.poNumber} saved as a draft.
          {canApprove ? " Approve it when it's ready to send." : ""}
        </p>
      )}
      {options ? (
        <PurchaseOrderForm
          key={order.updatedAt}
          options={options}
          orderId={order.id}
          lockedBranchId={order.branchId}
          initial={{
            supplierId: order.supplierId,
            warehouseId: order.warehouseId,
            orderDate: order.orderDate,
            expectedDate: order.expectedDate ?? "",
            notes: order.notes ?? "",
            lines: order.lines.map((l) => ({
              variantId: l.variantId,
              quantity: String(l.quantity),
              unitCost: String(l.unitCost),
              taxRateId: l.taxRateId ?? "",
            })),
          }}
        />
      ) : (
        <OrderView order={order} currency={currency} />
      )}
      {receipts && <Receipts receipts={receipts.items} currency={currency} />}
      {order.supplierName && (
        <p className="text-sm text-muted-foreground">
          <Link
            href={`/purchase-orders?supplierId=${order.supplierId}&status=all`}
            className="hover:underline"
          >
            All orders from {order.supplierName}
          </Link>
        </p>
      )}
    </>
  );
}

export default function PurchaseOrderPage(props: PageProps<"/purchase-orders/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <OrderDetails {...props} />
      </Suspense>
    </PageContainer>
  );
}
