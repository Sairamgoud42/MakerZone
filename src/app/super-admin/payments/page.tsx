import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/modules/core";
import { listPaymentsQuerySchema } from "@/modules/saas";
import { listPayments, type AdminPayment } from "@/modules/saas/server";

import { humanise, indiaDate, indiaDateTime } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";

export const metadata: Metadata = { title: "Payments" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type Filters = { search?: string; from?: string; to?: string; cursor?: string };

/** A link to this list with some filters changed. */
function listHref(filters: Filters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  const query = params.toString();
  return query ? `/payments?${query}` : "/payments";
}

const KIND_LABEL: Record<string, string> = {
  subscribe: "New plan",
  upgrade: "Upgrade",
  scheduled: "Scheduled change",
  renewal: "Renewal",
};

const METHOD_LABEL: Record<string, string> = {
  upi: "UPI",
  card: "Card",
  netbanking: "Netbanking",
  wallet: "Wallet",
  emandate: "Bank mandate",
  nach: "Bank mandate",
};

const REFUND_LABEL: Record<string, string> = {
  pending: "to send",
  processing: "being sent",
  processed: "sent",
  failed: "failed",
};

/** "Growth, monthly · Renewal" */
function whatFor(payment: AdminPayment): string {
  const plan = payment.planName
    ? `${payment.planName}${payment.billingCycle ? `, ${payment.billingCycle}` : ""}`
    : null;
  const kind = payment.kind ? (KIND_LABEL[payment.kind] ?? humanise(payment.kind)) : null;
  return [plan, kind].filter(Boolean).join(" · ") || "—";
}

function Refunds({ payment }: { payment: AdminPayment }) {
  if (payment.refunds.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <ul className="flex flex-col gap-0.5">
      {payment.refunds.map((refund) => (
        <li key={refund.id}>
          <span className="tabular-nums">{formatMoney(refund.amount, payment.currency)}</span>{" "}
          <span
            className={
              refund.status === "failed"
                ? "font-medium text-amber-700 dark:text-amber-400"
                : "text-muted-foreground"
            }
          >
            {REFUND_LABEL[refund.status] ?? refund.status}
          </span>
          {refund.creditNote && (
            <span className="block text-xs text-muted-foreground">{refund.creditNote}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

async function Payments({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdminPage();
  const raw = await searchParams;
  const input = {
    search: typeof raw.search === "string" ? raw.search : undefined,
    from: typeof raw.from === "string" && raw.from ? raw.from : undefined,
    to: typeof raw.to === "string" && raw.to ? raw.to : undefined,
    cursor: typeof raw.cursor === "string" ? raw.cursor : undefined,
  };
  const parsed = listPaymentsQuerySchema.safeParse(input);
  // Dates that don't work are dropped (and said so); the search is kept.
  const query = parsed.success
    ? parsed.data
    : listPaymentsQuerySchema.parse({ search: input.search });
  const problem = parsed.success ? null : (parsed.error.issues[0]?.message ?? "Check the dates.");
  const page = await listPayments(ctx.client, query);
  const filters = { search: query.search, from: query.from, to: query.to };
  const filtered = Boolean(query.search || query.from || query.to);

  return (
    <>
      {/* Plain GET form: filters live in the URL, so they can be shared and bookmarked. */}
      <form className="flex flex-wrap items-end gap-2" role="search">
        <label className="flex min-w-64 flex-1 flex-col gap-1.5 text-sm">
          Search
          <Input
            name="search"
            defaultValue={query.search ?? ""}
            placeholder="Business name or address, or a Razorpay payment id"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          From
          <Input type="date" name="from" defaultValue={query.from ?? ""} className="w-40" />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          To
          <Input type="date" name="to" defaultValue={query.to ?? ""} className="w-40" />
        </label>
        <Button type="submit">Search</Button>
        {filtered && (
          <Button asChild variant="ghost">
            <Link href="/payments">Clear</Link>
          </Button>
        )}
      </form>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem} Showing every date.
        </p>
      )}

      <p className="text-sm" data-testid="payments-summary">
        <span className="font-medium tabular-nums">{page.summary.payments}</span>{" "}
        {page.summary.payments === 1 ? "payment" : "payments"}
        {filtered ? " matching" : ""} ·{" "}
        <span className="font-medium tabular-nums">{formatMoney(page.summary.collected)}</span>{" "}
        collected · <span className="tabular-nums">{formatMoney(page.summary.refunded)}</span>{" "}
        refunded <span className="text-muted-foreground">(GST included, India time)</span>
      </p>

      {page.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payments match.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Paid
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Business
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  For
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Amount
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Invoice
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Refunds
                </th>
              </tr>
            </thead>
            <tbody>
              {page.data.map((p) => (
                <tr key={p.id} className="border-t align-top">
                  <td className="px-4 py-2 tabular-nums">
                    {indiaDateTime.format(new Date(p.paidAt))}
                    <div className="font-mono text-xs text-muted-foreground">
                      {p.providerPaymentId}
                    </div>
                  </td>
                  <td className="px-4 py-2">
                    <Link
                      href={`/tenants/${p.business.id}`}
                      className="font-medium hover:underline"
                    >
                      {p.business.name}
                    </Link>
                    <div className="text-xs text-muted-foreground">{p.business.slug}</div>
                  </td>
                  <td className="px-4 py-2">
                    {whatFor(p)}
                    {p.periodEnd && (
                      <div className="text-xs text-muted-foreground">
                        Until {indiaDate.format(new Date(p.periodEnd))}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {formatMoney(p.amount, p.currency)}
                    <div className="text-xs text-muted-foreground">
                      {p.method ? (METHOD_LABEL[p.method] ?? p.method) : humanise(p.provider)}
                    </div>
                  </td>
                  <td className="px-4 py-2">
                    {p.invoice ? (
                      p.invoice.number
                    ) : (
                      <span className="text-muted-foreground">
                        {p.amount > 0 ? "Being prepared" : "—"}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    <Refunds payment={p} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav aria-label="Pages" className="flex gap-2">
        {query.cursor && (
          <Button asChild variant="outline" size="sm">
            <Link href={listHref(filters)}>First page</Link>
          </Button>
        )}
        {page.nextCursor && (
          <Button asChild variant="outline" size="sm">
            <Link href={listHref({ ...filters, cursor: page.nextCursor })}>Next page</Link>
          </Button>
        )}
      </nav>
    </>
  );
}

export default function PaymentsPage({ searchParams }: PageProps<"/super-admin/payments">) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-10">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Payments</h1>
        <p className="text-sm text-muted-foreground">
          Every subscription payment, newest first, with its GST invoice and any refund. A
          business&apos;s invoices are on its own subscription page.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Payments searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
