import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { z } from "zod";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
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
import { getGoodsReceipt } from "@/modules/inventory/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { formatDate } from "../../purchase-orders/status";
import { inventoryUnavailable } from "../../stock/_lib/access";

export const metadata: Metadata = { title: "Goods receipt" };

async function ReceiptDetails({ params, searchParams }: PageProps<"/goods-receipts/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/goods-receipts/${id}`);
  const unavailable = inventoryUnavailable(ctx, "inventory.stock.view");
  if (unavailable) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable}
      </p>
    );
  }
  if (!z.uuid().safeParse(id).success) notFound();
  let receipt;
  try {
    receipt = await getGoodsReceipt(ctx.client, ctx.tenant.id, id);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  const currency = await getBusinessCurrency(ctx.client, ctx.tenant.id);
  const money = (n: number) => formatMoney(n, currency);
  const created = (await searchParams).created === "1";
  const facts: [string, ReactNode][] = [
    ["Supplier", receipt.supplierName ?? "Not shown"],
    [
      "Purchase order",
      receipt.purchaseOrderId ? (
        receipt.poNumber ? (
          <Link href={`/purchase-orders/${receipt.purchaseOrderId}`} className="hover:underline">
            {receipt.poNumber}
          </Link>
        ) : (
          "Yes"
        )
      ) : (
        "None (received directly)"
      ),
    ],
    ["Arrived at", [receipt.branchName, receipt.warehouseName].filter(Boolean).join(" › ")],
    ["Received on", formatDate(receipt.receivedDate)],
  ];
  if (receipt.supplierRef) facts.push(["Supplier's challan or bill", receipt.supplierRef]);
  if (receipt.notes) facts.push(["Notes", receipt.notes]);

  return (
    <>
      <PageHeader
        title={receipt.grnNumber}
        description={`${money(receipt.subtotal)} before GST`}
        breadcrumbs={[{ label: "Goods received", href: "/goods-receipts" }]}
      />
      {created && (
        <p role="status" className="text-sm text-success">
          Goods received: they are in stock now.
        </p>
      )}
      <SectionCard title="Details">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[12rem_1fr]">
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
              <TableHead className="text-right">Received</TableHead>
              <TableHead className="text-right">Cost each</TableHead>
              <TableHead className="text-right">Value</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {receipt.lines.map((l) => (
              <TableRow key={l.id}>
                <TableCell>
                  <span className="font-medium">{l.label}</span>
                  {l.sku && <span className="block text-xs text-muted-foreground">{l.sku}</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatQuantity(l.quantity)} {l.unit ?? ""}
                </TableCell>
                <TableCell className="text-right tabular-nums">{money(l.unitCost)}</TableCell>
                <TableCell className="text-right tabular-nums">{money(l.amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </SectionCard>
      <p className="text-sm text-muted-foreground">
        <Link href="/stock/ledger" className="hover:underline">
          See the stock ledger
        </Link>
      </p>
    </>
  );
}

export default function GoodsReceiptPage(props: PageProps<"/goods-receipts/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <ReceiptDetails {...props} />
      </Suspense>
    </PageContainer>
  );
}
