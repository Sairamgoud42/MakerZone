import { Download, FileText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { isAppError } from "@/lib/errors";
import {
  PAYMENT_METHOD_LABELS,
  addressLines,
  formatMoney,
  gstStateName,
  type MembershipBalance,
} from "@/modules/core";
import {
  getInvoice,
  listInvoicePayments,
  type Invoice,
  type InvoiceParty,
  type Payment,
} from "@/modules/core/server";
import { listCustomerMemberships } from "@/modules/salon/server";
import { type RequestContext } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { InvoiceStatusBadge } from "../status-badge";
import { CancelInvoice } from "./cancel-invoice";
import { RecordPayment } from "./record-payment";
import { ReversePayment } from "./reverse-payment";

const TIME = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

/** The customer's memberships with a balance that can pay this invoice (Task 11.2). */
async function membershipBalances(
  ctx: RequestContext,
  invoice: Invoice,
): Promise<MembershipBalance[]> {
  if (
    !invoice.customerId ||
    !ctx.enabledModules.has("salon") ||
    !ctx.permissions.has("core.customer.view") ||
    invoice.lines.some((l) => l.itemType === "membership")
  ) {
    return [];
  }
  try {
    const held = await listCustomerMemberships(ctx.client, invoice.customerId, { usable: true });
    return held.flatMap((m) =>
      m.kind === "value" && m.balance !== null
        ? [{ id: m.id, name: m.name, balance: m.balance }]
        : [],
    );
  } catch (error) {
    // The customer was removed since.
    if (isAppError(error) && error.code === "NOT_FOUND") return [];
    throw error;
  }
}

function Payments({
  invoice,
  payments,
  memberships,
  canRecord,
  canReverse,
}: {
  invoice: Invoice;
  payments: Payment[];
  memberships: MembershipBalance[];
  canRecord: boolean;
  canReverse: boolean;
}) {
  const balance = invoice.grandTotal - invoice.amountPaid;
  const money = (n: number) => formatMoney(n, invoice.currency);
  return (
    <section className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-medium">
          Payments
          {invoice.status !== "cancelled" && balance > 0 && (
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              {money(balance)} due
            </span>
          )}
        </h2>
        {canRecord && balance > 0 && (
          <RecordPayment
            invoiceId={invoice.id}
            balance={balance}
            currency={invoice.currency}
            memberships={memberships}
          />
        )}
      </div>
      {payments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payments yet.</p>
      ) : (
        <ul className="flex flex-col divide-y text-sm">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className={p.status === "reversed" ? "line-through" : "font-medium"}>
                {PAYMENT_METHOD_LABELS[p.method]}
              </span>
              <span className="text-muted-foreground">{TIME.format(new Date(p.receivedAt))}</span>
              {p.reference && <span className="text-muted-foreground">Ref {p.reference}</span>}
              {p.status === "reversed" && (
                <span className="text-xs text-muted-foreground">Reversed: {p.reverseReason}</span>
              )}
              <span
                className={`ml-auto tabular-nums ${p.status === "reversed" ? "text-muted-foreground line-through" : ""}`}
              >
                {money(p.amount)}
              </span>
              {canReverse && p.status === "completed" && (
                <ReversePayment
                  paymentId={p.id}
                  label={`${PAYMENT_METHOD_LABELS[p.method]} ${money(p.amount)}`}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export const metadata: Metadata = { title: "Invoice" };

const DATE = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" });

/** The PDF is a Route Handler, so plain links (not next/link). */
function PdfLinks({ id }: { id: string }) {
  const href = `/api/v1/invoices/${id}/pdf`;
  return (
    <>
      <Button asChild variant="outline" size="sm">
        <a href={href} target="_blank" rel="noopener">
          <FileText aria-hidden />
          View PDF
        </a>
      </Button>
      <Button asChild variant="outline" size="sm">
        <a href={`${href}?download=1`} download>
          <Download aria-hidden />
          Download
        </a>
      </Button>
    </>
  );
}

function Party({
  title,
  party,
  gstin,
  patientNumber,
}: {
  title: string;
  party: InvoiceParty;
  gstin?: string | null;
  patientNumber?: string | null;
}) {
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {title}
      </span>
      <span className="font-medium">{party.name ?? "Walk-in customer"}</span>
      {patientNumber && <span>Patient no. {patientNumber}</span>}
      {addressLines(party.address).map((line) => (
        <span key={line}>{line}</span>
      ))}
      {party.phone && <span>{party.phone}</span>}
      {party.email && <span>{party.email}</span>}
      {gstin && <span>GSTIN {gstin}</span>}
    </div>
  );
}

function Totals({ invoice }: { invoice: Invoice }) {
  const money = (n: number) => formatMoney(n, invoice.currency);
  const rows: [string, number][] = [["Taxable value", invoice.subtotal]];
  if (invoice.discountTotal > 0) {
    rows.unshift([`Discount (${invoice.discountPercent}%)`, -invoice.discountTotal]);
  }
  if (invoice.supply === "inter") rows.push(["IGST", invoice.igstTotal]);
  else if (invoice.supply === "intra") {
    rows.push(["CGST", invoice.cgstTotal], ["SGST", invoice.sgstTotal]);
  }
  if (invoice.cessTotal > 0) rows.push(["Cess", invoice.cessTotal]);
  if (invoice.roundOff !== 0) rows.push(["Round-off", invoice.roundOff]);
  return (
    <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-x-6 gap-y-1 text-sm tabular-nums">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-right">{money(value)}</dd>
        </div>
      ))}
      <dt className="border-t pt-1 font-semibold">Total</dt>
      <dd className="border-t pt-1 text-right font-semibold">{money(invoice.grandTotal)}</dd>
      {invoice.status !== "cancelled" && invoice.amountPaid > 0 && (
        <>
          <dt className="text-muted-foreground">Paid</dt>
          <dd className="text-right">{money(invoice.amountPaid)}</dd>
          <dt className="font-medium">Balance</dt>
          <dd className="text-right font-medium">
            {money(invoice.grandTotal - invoice.amountPaid)}
          </dd>
        </>
      )}
    </dl>
  );
}

async function InvoiceDetails({ params }: PageProps<"/invoices/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/invoices/${id}`);
  if (!ctx.permissions.has("core.invoice.view") || !z.uuid().safeParse(id).success) notFound();

  let invoice: Invoice;
  try {
    invoice = await getInvoice(ctx.client, ctx.tenant.id, id);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  const active = ctx.tenant.status === "active";
  const inBranch =
    ctx.membership.allBranches || ctx.membership.branchIds.includes(invoice.branchId);
  const canCancel =
    invoice.status !== "cancelled" &&
    invoice.amountPaid === 0 &&
    active &&
    inBranch &&
    ctx.permissions.has("core.invoice.update");
  const canSeePayments = ctx.permissions.has("core.payment.view");
  const payments = canSeePayments
    ? await listInvoicePayments(ctx.client, ctx.tenant.id, invoice.id)
    : [];
  const canRecord =
    invoice.status !== "cancelled" &&
    active &&
    inBranch &&
    ctx.permissions.has("core.payment.create");
  const memberships =
    canSeePayments && canRecord && invoice.grandTotal > invoice.amountPaid
      ? await membershipBalances(ctx, invoice)
      : [];
  const money = (n: number) => formatMoney(n, invoice.currency);
  const taxed = invoice.docType === "tax_invoice";

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-3 font-heading text-2xl font-semibold tracking-tight">
          <span className="font-mono">{invoice.invoiceNumber}</span>
          <InvoiceStatusBadge status={invoice.status} />
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <PdfLinks id={invoice.id} />
          {canCancel && <CancelInvoice id={invoice.id} number={invoice.invoiceNumber} />}
        </div>
      </div>
      {invoice.status === "cancelled" && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          Cancelled{invoice.cancelledAt ? ` on ${DATE.format(new Date(invoice.cancelledAt))}` : ""}:{" "}
          {invoice.cancelReason}
        </p>
      )}

      <article className="flex flex-col gap-6 rounded-lg border bg-card p-6">
        <header className="flex flex-wrap justify-between gap-6">
          <div className="flex flex-col gap-0.5 text-sm">
            <span className="font-heading text-lg font-semibold">
              {invoice.seller.legalName ?? invoice.seller.displayName}
            </span>
            {invoice.seller.branchName && <span>{invoice.seller.branchName}</span>}
            {addressLines(invoice.seller.address).map((line) => (
              <span key={line}>{line}</span>
            ))}
            {invoice.seller.gstin && <span>GSTIN {invoice.seller.gstin}</span>}
            {invoice.seller.pan && !invoice.seller.gstin && <span>PAN {invoice.seller.pan}</span>}
          </div>
          <div className="flex flex-col gap-0.5 text-right text-sm">
            <span className="font-heading text-lg font-semibold">
              {taxed ? "Tax invoice" : "Bill of supply"}
            </span>
            <span>
              No. <span className="font-mono">{invoice.invoiceNumber}</span>
            </span>
            <span>{DATE.format(new Date(`${invoice.invoiceDate}T00:00:00Z`))}</span>
            {taxed && invoice.placeOfSupply && (
              <span>
                Place of supply: {gstStateName(invoice.placeOfSupply)} ({invoice.placeOfSupply})
              </span>
            )}
          </div>
        </header>

        <Party
          title="Bill to"
          party={invoice.billTo}
          gstin={invoice.buyerGstin}
          patientNumber={invoice.patientNumber}
        />

        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="py-2 font-medium">#</th>
                <th className="py-2 font-medium">Item</th>
                <th className="py-2 font-medium">HSN/SAC</th>
                <th className="py-2 text-right font-medium">Qty</th>
                <th className="py-2 text-right font-medium">Rate</th>
                <th className="py-2 text-right font-medium">Discount</th>
                <th className="py-2 text-right font-medium">Taxable</th>
                {taxed && <th className="py-2 text-right font-medium">GST</th>}
                <th className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {invoice.lines.map((l) => (
                <tr key={l.position} className="border-b last:border-0">
                  <td className="py-2">{l.position}</td>
                  <td className="py-2">{l.description}</td>
                  <td className="py-2">{l.hsnSac ?? ""}</td>
                  <td className="py-2 text-right">{l.qty}</td>
                  <td className="py-2 text-right">{money(l.unitPrice)}</td>
                  <td className="py-2 text-right">{l.discount > 0 ? money(l.discount) : ""}</td>
                  <td className="py-2 text-right">{money(l.taxableValue)}</td>
                  {taxed && (
                    <td className="py-2 text-right">
                      {l.taxRate > 0 ? (
                        <>
                          {money(l.cgst + l.sgst + l.igst + l.cess)}
                          <span className="block text-xs text-muted-foreground">
                            {l.taxRate}%{l.cessRate > 0 ? ` + ${l.cessRate}% cess` : ""}
                          </span>
                        </>
                      ) : (
                        ""
                      )}
                    </td>
                  )}
                  <td className="py-2 text-right">{money(l.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Totals invoice={invoice} />
        {(invoice.invoiceDiscount > 0 || invoice.discountApproved) && (
          <p className="text-right text-xs text-muted-foreground">
            {invoice.invoiceDiscount > 0 &&
              `Includes a bill discount of ${money(invoice.invoiceDiscount)}, shared across the items before tax. `}
            {invoice.discountApproved && "Discount approved by a manager."}
          </p>
        )}

        {invoice.notes && <p className="text-sm text-muted-foreground">{invoice.notes}</p>}
        {!taxed && (
          <p className="text-xs text-muted-foreground">
            The branch is not registered for GST, so no GST is charged.
          </p>
        )}
      </article>

      {canSeePayments && (
        <Payments
          invoice={invoice}
          payments={payments}
          memberships={memberships}
          canRecord={canRecord}
          canReverse={active && inBranch && ctx.permissions.has("core.payment.update")}
        />
      )}
    </>
  );
}

export default function InvoicePage(props: PageProps<"/invoices/[id]">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/invoices" className="text-sm text-muted-foreground hover:text-foreground">
        ← Invoices
      </Link>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <InvoiceDetails {...props} />
      </Suspense>
    </div>
  );
}
