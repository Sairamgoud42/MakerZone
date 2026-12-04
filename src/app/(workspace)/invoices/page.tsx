import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import {
  INVOICE_STATUSES,
  INVOICE_STATUS_LABELS,
  formatMoney,
  listInvoicesQuerySchema,
  type ListInvoicesQuery,
} from "@/modules/core";
import { getDiscountSettings, listInvoices } from "@/modules/core/server";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { ApproveDiscount } from "./approve-discount";
import { InvoiceStatusBadge } from "./status-badge";

export const metadata: Metadata = { title: "Invoices" };

const DATE = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });

function invoicesHref(query: Partial<ListInvoicesQuery>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "" && !(key === "page" && value === 1)) {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? `/invoices?${qs}` : "/invoices";
}

async function Invoices({
  searchParams,
}: {
  searchParams: PageProps<"/invoices">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/invoices");
  if (!ctx.permissions.has("core.invoice.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to invoices.
      </p>
    );
  }
  const raw = await searchParams;
  const pick = (key: string) => (typeof raw[key] === "string" ? (raw[key] as string) : undefined);
  const parsed = listInvoicesQuerySchema.safeParse({
    branchId: pick("branchId"),
    status: pick("status"),
    from: pick("from"),
    to: pick("to"),
    q: pick("q"),
    page: pick("page"),
  });
  const query = parsed.success ? parsed.data : listInvoicesQuerySchema.parse({});
  const canApprove = ctx.tenant.status === "active" && ctx.permissions.has("core.discount.approve");
  const [result, branches, discounts] = await Promise.all([
    listInvoices(ctx.client, ctx.tenant.id, query),
    listBranches(ctx.client, ctx.tenant.id, { includeInactive: true }),
    getDiscountSettings(ctx.client, ctx.tenant.id),
  ]);
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const visibleBranches = branches.filter(
    (b) => ctx.membership.allBranches || ctx.membership.branchIds.includes(b.id),
  );
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const filters = {
    branchId: query.branchId,
    status: query.status,
    from: query.from,
    to: query.to,
    q: query.q,
  };

  const canBill = ctx.tenant.status === "active" && ctx.permissions.has("core.invoice.create");

  return (
    <div className="flex flex-col gap-4">
      {(canApprove || canBill) && (
        <div className="flex flex-wrap justify-end gap-2">
          {canApprove && (
            <ApproveDiscount
              branches={visibleBranches
                .filter((b) => b.isActive)
                .map((b) => ({ id: b.id, name: b.name }))}
              limit={discounts.discountApprovalPercent}
            />
          )}
          {canBill && (
            <Button asChild size="sm">
              <Link href="/invoices/new">New bill</Link>
            </Button>
          )}
        </div>
      )}
      <nav aria-label="Filter by status" className="flex flex-wrap gap-2 text-sm">
        <Link
          href={invoicesHref({ ...filters, status: undefined })}
          aria-current={!query.status ? "page" : undefined}
          className="rounded-full border px-3 py-1 aria-[current=page]:bg-muted aria-[current=page]:font-medium"
        >
          All
        </Link>
        {INVOICE_STATUSES.map((s) => (
          <Link
            key={s}
            href={invoicesHref({ ...filters, status: s })}
            aria-current={query.status === s ? "page" : undefined}
            className="rounded-full border px-3 py-1 aria-[current=page]:bg-muted aria-[current=page]:font-medium"
          >
            {INVOICE_STATUS_LABELS[s]}
          </Link>
        ))}
      </nav>

      <form action="/invoices" className="flex flex-wrap items-end gap-2 text-sm">
        {query.status && <input type="hidden" name="status" value={query.status} />}
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">Number</span>
          <input
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="e.g. 0042"
            className="h-9 w-36 rounded-md border border-input bg-transparent px-3"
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
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">From</span>
          <input
            type="date"
            name="from"
            defaultValue={query.from ?? ""}
            className="h-9 rounded-md border border-input bg-transparent px-3"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">To</span>
          <input
            type="date"
            name="to"
            defaultValue={query.to ?? ""}
            className="h-9 rounded-md border border-input bg-transparent px-3"
          />
        </label>
        <Button type="submit" variant="outline">
          Filter
        </Button>
      </form>

      {result.items.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          {Object.values(filters).some(Boolean)
            ? "No invoices match these filters."
            : "No invoices yet. Bills you raise at the counter will appear here."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Number
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Date
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Customer
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">
                  Branch
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Total
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((inv) => (
                <tr key={inv.id} className="border-t hover:bg-muted/30">
                  <td className="px-4 py-2 font-mono">
                    <Link href={`/invoices/${inv.id}`} className="hover:underline">
                      {inv.invoiceNumber}
                    </Link>
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    {DATE.format(new Date(`${inv.invoiceDate}T00:00:00Z`))}
                  </td>
                  <td className="px-4 py-2">{inv.billToName ?? "Walk-in"}</td>
                  <td className="hidden px-4 py-2 md:table-cell">
                    {branchName.get(inv.branchId) ?? ""}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {formatMoney(inv.grandTotal, inv.currency)}
                  </td>
                  <td className="px-4 py-2">
                    <InvoiceStatusBadge status={inv.status} />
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
            <Link href={invoicesHref({ ...filters, page: query.page - 1 })} className="underline">
              ← Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground">
            Page {query.page} of {pages} · {result.total.toLocaleString("en-IN")} invoices
          </span>
          {query.page < pages ? (
            <Link href={invoicesHref({ ...filters, page: query.page + 1 })} className="underline">
              Older →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}

export default function InvoicesPage(props: PageProps<"/invoices">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Invoices</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Invoices searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
