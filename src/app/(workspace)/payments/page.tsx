import { Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Pagination } from "@/components/shared/pagination";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState } from "@/components/shared/empty-state";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  formatMoney,
  listPaymentsQuerySchema,
  type ListPaymentsQuery,
} from "@/modules/core";
import {
  getBusinessCurrency,
  getBusinessToday,
  getPaymentSummary,
  listPayments,
} from "@/modules/core/server";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";

export const metadata: Metadata = { title: "Payments" };

const TIME = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

function paymentsHref(query: Partial<ListPaymentsQuery>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "" && !(key === "page" && value === 1)) {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? `/payments?${qs}` : "/payments";
}

async function Payments({
  searchParams,
}: {
  searchParams: PageProps<"/payments">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/payments");
  if (!ctx.permissions.has("core.payment.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to payments.
      </p>
    );
  }
  const raw = await searchParams;
  const pick = (key: string) => (typeof raw[key] === "string" ? (raw[key] as string) : undefined);
  const today = await getBusinessToday(ctx.client, ctx.tenant.id);
  const parsed = listPaymentsQuerySchema.safeParse({
    branchId: pick("branchId"),
    method: pick("method"),
    from: pick("from") ?? today,
    to: pick("to") ?? today,
    page: pick("page"),
  });
  const query = parsed.success
    ? parsed.data
    : listPaymentsQuerySchema.parse({ from: today, to: today });
  const from = query.from ?? today;
  const to = query.to ?? today;
  const [result, summary, branches, currency] = await Promise.all([
    listPayments(ctx.client, ctx.tenant.id, query),
    getPaymentSummary(ctx.client, ctx.tenant.id, {
      from,
      to: to < from ? from : to,
      branchId: query.branchId,
    }),
    listBranches(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const money = (n: number) => formatMoney(n, currency);
  const visibleBranches = branches.filter(
    (b) => ctx.membership.allBranches || ctx.membership.branchIds.includes(b.id),
  );
  const filters = { branchId: query.branchId, from, to };
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));

  return (
    <div className="flex flex-col gap-4">
      <form action="/payments" className="flex flex-wrap items-end gap-2 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">From</span>
          <Input type="date" name="from" defaultValue={from} className="w-auto" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">To</span>
          <Input type="date" name="to" defaultValue={to} className="w-auto" />
        </label>
        {visibleBranches.length > 1 && (
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">Branch</span>
            <NativeSelect name="branchId" defaultValue={query.branchId ?? ""}>
              <NativeSelectOption value="">All branches</NativeSelectOption>
              {visibleBranches.map((b) => (
                <NativeSelectOption key={b.id} value={b.id}>
                  {b.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        )}
        <Button type="submit" variant="outline">
          Show
        </Button>
      </form>

      <section aria-label="Totals" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <div className="col-span-2 grid xl:col-span-1">
          <StatCard
            label={from === to && from === today ? "Collected today" : "Collected"}
            value={money(summary.total)}
            note={`${summary.count} ${summary.count === 1 ? "payment" : "payments"}`}
            icon={Wallet}
          />
        </div>
        {summary.methods.map((m) => (
          <Link
            key={m.method}
            href={paymentsHref({
              ...filters,
              method: query.method === m.method ? undefined : m.method,
            })}
            aria-current={query.method === m.method ? "true" : undefined}
            className="flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-4 shadow-xs outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=true]:border-primary aria-[current=true]:bg-muted"
          >
            <p className="text-sm text-muted-foreground">{PAYMENT_METHOD_LABELS[m.method]}</p>
            <p className="text-lg font-medium tabular-nums">{money(m.total)}</p>
            <p className="text-xs text-muted-foreground">{m.count}</p>
          </Link>
        ))}
      </section>

      {query.method && (
        <p className="text-sm">
          Showing {PAYMENT_METHOD_LABELS[query.method]} only ·{" "}
          <Link href={paymentsHref(filters)} className="underline">
            show all
          </Link>
        </p>
      )}

      {result.items.length === 0 ? (
        <EmptyState icon={Wallet}>No payments in this period.</EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Received</TableHead>
              <TableHead scope="col">Invoice</TableHead>
              <TableHead scope="col">Method</TableHead>
              <TableHead scope="col" className="hidden md:table-cell">
                Reference
              </TableHead>
              <TableHead scope="col" className="text-right">
                Amount
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((p) => (
              <TableRow key={p.id}>
                <TableCell className="whitespace-nowrap">
                  {TIME.format(new Date(p.receivedAt))}
                </TableCell>
                <TableCell className="font-mono whitespace-nowrap">
                  <Link href={`/invoices/${p.invoiceId}`} className="hover:underline">
                    {p.invoiceNumber ?? "Invoice"}
                  </Link>
                </TableCell>
                <TableCell>
                  {PAYMENT_METHOD_LABELS[p.method]}
                  {p.status === "reversed" && (
                    <StatusBadge tone="neutral" className="ml-2">
                      Reversed
                    </StatusBadge>
                  )}
                </TableCell>
                <TableCell className="hidden md:table-cell">{p.reference ?? ""}</TableCell>
                <TableCell
                  className={`text-right tabular-nums ${p.status === "reversed" ? "text-muted-foreground line-through" : ""}`}
                >
                  {money(p.amount)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Pagination
        page={query.page}
        pages={pages}
        href={(page) => paymentsHref({ ...filters, method: query.method, page })}
        previousLabel="Newer"
        nextLabel="Older"
      />
      <p className="text-xs text-muted-foreground">
        Totals count completed payments only; reversed ones are listed but not counted. Neither are
        payments from a membership: that money came in when it was sold. Methods:{" "}
        {PAYMENT_METHODS.map((m) => PAYMENT_METHOD_LABELS[m]).join(", ")}.
      </p>
    </div>
  );
}

export default function PaymentsPage(props: PageProps<"/payments">) {
  return (
    <PageContainer>
      <PageHeader title="Payments" />
      <Suspense fallback={<TableSkeleton />}>
        <Payments searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
