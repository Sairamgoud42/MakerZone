import type { Metadata } from "next";
import { SearchX } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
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
              refund.status === "failed" ? "font-medium text-warning" : "text-muted-foreground"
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
      <form className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4" role="search">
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
        <EmptyState icon={SearchX}>No payments match.</EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Paid</TableHead>
              <TableHead scope="col">Business</TableHead>
              <TableHead scope="col">For</TableHead>
              <TableHead scope="col" className="text-right">
                Amount
              </TableHead>
              <TableHead scope="col">Invoice</TableHead>
              <TableHead scope="col">Refunds</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.data.map((p) => (
              <TableRow key={p.id} className="[&>td]:align-top">
                <TableCell className="whitespace-nowrap tabular-nums">
                  {indiaDateTime.format(new Date(p.paidAt))}
                  <div className="font-mono text-xs text-muted-foreground">
                    {p.providerPaymentId}
                  </div>
                </TableCell>
                <TableCell>
                  <Link href={`/tenants/${p.business.id}`} className="font-medium hover:underline">
                    {p.business.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">{p.business.slug}</div>
                </TableCell>
                <TableCell>
                  {whatFor(p)}
                  {p.periodEnd && (
                    <div className="text-xs text-muted-foreground">
                      Until {indiaDate.format(new Date(p.periodEnd))}
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatMoney(p.amount, p.currency)}
                  <div className="text-xs text-muted-foreground">
                    {p.method ? (METHOD_LABEL[p.method] ?? p.method) : humanise(p.provider)}
                  </div>
                </TableCell>
                <TableCell>
                  {p.invoice ? (
                    p.invoice.number
                  ) : (
                    <span className="text-muted-foreground">
                      {p.amount > 0 ? "Being prepared" : "—"}
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  <Refunds payment={p} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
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
    <PageContainer>
      <PageHeader
        title="Payments"
        description={
          <>
            Every subscription payment, newest first, with its GST invoice and any refund. A
            business&apos;s invoices are on its own subscription page.
          </>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <Payments searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}
