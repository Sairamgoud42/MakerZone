import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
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
          <input
            type="date"
            name="from"
            defaultValue={from}
            className="h-9 rounded-md border border-input bg-transparent px-3"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">To</span>
          <input
            type="date"
            name="to"
            defaultValue={to}
            className="h-9 rounded-md border border-input bg-transparent px-3"
          />
        </label>
        {visibleBranches.length > 1 && (
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">Branch</span>
            <select
              name="branchId"
              defaultValue={query.branchId ?? ""}
              className="h-9 rounded-md border border-input bg-transparent px-3"
            >
              <option value="">All branches</option>
              {visibleBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button type="submit" variant="outline">
          Show
        </Button>
      </form>

      <section aria-label="Totals" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">
            Collected{from === to ? (from === today ? " today" : "") : ""}
          </p>
          <p className="text-xl font-semibold tabular-nums">{money(summary.total)}</p>
          <p className="text-xs text-muted-foreground">
            {summary.count} {summary.count === 1 ? "payment" : "payments"}
          </p>
        </div>
        {summary.methods.map((m) => (
          <Link
            key={m.method}
            href={paymentsHref({
              ...filters,
              method: query.method === m.method ? undefined : m.method,
            })}
            aria-current={query.method === m.method ? "true" : undefined}
            className="rounded-lg border p-3 hover:bg-muted/40 aria-[current=true]:bg-muted"
          >
            <p className="text-xs text-muted-foreground">{PAYMENT_METHOD_LABELS[m.method]}</p>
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
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          No payments in this period.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Received
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Invoice
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Method
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">
                  Reference
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((p) => (
                <tr key={p.id} className="border-t">
                  <td className="px-4 py-2 whitespace-nowrap">
                    {TIME.format(new Date(p.receivedAt))}
                  </td>
                  <td className="px-4 py-2 font-mono">
                    <Link href={`/invoices/${p.invoiceId}`} className="hover:underline">
                      {p.invoiceNumber ?? "Invoice"}
                    </Link>
                  </td>
                  <td className="px-4 py-2">
                    {PAYMENT_METHOD_LABELS[p.method]}
                    {p.status === "reversed" && (
                      <span className="ml-2 text-xs text-muted-foreground">Reversed</span>
                    )}
                  </td>
                  <td className="hidden px-4 py-2 md:table-cell">{p.reference ?? ""}</td>
                  <td
                    className={`px-4 py-2 text-right tabular-nums ${p.status === "reversed" ? "text-muted-foreground line-through" : ""}`}
                  >
                    {money(p.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-between text-sm">
          {query.page > 1 ? (
            <Link
              href={paymentsHref({ ...filters, method: query.method, page: query.page - 1 })}
              className="underline"
            >
              ← Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground">
            Page {query.page} of {pages}
          </span>
          {query.page < pages ? (
            <Link
              href={paymentsHref({ ...filters, method: query.method, page: query.page + 1 })}
              className="underline"
            >
              Older →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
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
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Payments</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Payments searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
