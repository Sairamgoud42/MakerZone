import { Plus, Receipt } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { FilterTabs } from "@/components/shared/filter-tabs";
import { Pagination } from "@/components/shared/pagination";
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

/** What the header offers: approving a discount, and a new bill. */
async function InvoiceActions() {
  const ctx = await requireWorkspacePage("/invoices");
  if (ctx.tenant.status !== "active" || !ctx.permissions.has("core.invoice.view")) return null;
  const canApprove = ctx.permissions.has("core.discount.approve");
  const canBill = ctx.permissions.has("core.invoice.create");
  const [branches, discounts] = canApprove
    ? await Promise.all([
        listBranches(ctx.client, ctx.tenant.id),
        getDiscountSettings(ctx.client, ctx.tenant.id),
      ])
    : [[], null];
  const mine = branches.filter(
    (b) => b.isActive && (ctx.membership.allBranches || ctx.membership.branchIds.includes(b.id)),
  );
  return (
    <>
      {discounts && (
        <ApproveDiscount
          branches={mine.map((b) => ({ id: b.id, name: b.name }))}
          limit={discounts.discountApprovalPercent}
        />
      )}
      {canBill && (
        <Button asChild size="sm">
          <Link href="/invoices/new">
            <Plus aria-hidden />
            New bill
          </Link>
        </Button>
      )}
    </>
  );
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
  const [result, branches] = await Promise.all([
    listInvoices(ctx.client, ctx.tenant.id, query),
    listBranches(ctx.client, ctx.tenant.id, { includeInactive: true }),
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

  return (
    <div className="flex flex-col gap-4">
      <FilterTabs
        label="Filter by status"
        items={[
          {
            href: invoicesHref({ ...filters, status: undefined }),
            label: "All",
            current: !query.status,
          },
          ...INVOICE_STATUSES.map((s) => ({
            href: invoicesHref({ ...filters, status: s }),
            label: INVOICE_STATUS_LABELS[s],
            current: query.status === s,
          })),
        ]}
      />

      <form action="/invoices" className="flex flex-wrap items-end gap-2 text-sm">
        {query.status && <input type="hidden" name="status" value={query.status} />}
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">Number</span>
          <Input name="q" defaultValue={query.q ?? ""} placeholder="e.g. 0042" className="w-36" />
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
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">From</span>
          <Input type="date" name="from" defaultValue={query.from ?? ""} className="w-auto" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">To</span>
          <Input type="date" name="to" defaultValue={query.to ?? ""} className="w-auto" />
        </label>
        <Button type="submit" variant="outline">
          Filter
        </Button>
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={Receipt}>
          {Object.values(filters).some(Boolean)
            ? "No invoices match these filters."
            : "No invoices yet. Bills you raise at the counter will appear here."}
        </EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Number</TableHead>
              <TableHead scope="col">Date</TableHead>
              <TableHead scope="col">Customer</TableHead>
              <TableHead scope="col" className="hidden md:table-cell">
                Branch
              </TableHead>
              <TableHead scope="col" className="text-right">
                Total
              </TableHead>
              <TableHead scope="col">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((inv) => (
              <TableRow key={inv.id}>
                <TableCell className="font-mono whitespace-nowrap">
                  <Link href={`/invoices/${inv.id}`} className="font-medium hover:underline">
                    {inv.invoiceNumber}
                  </Link>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {DATE.format(new Date(`${inv.invoiceDate}T00:00:00Z`))}
                </TableCell>
                <TableCell>{inv.billToName ?? "Walk-in"}</TableCell>
                <TableCell className="hidden md:table-cell">
                  {branchName.get(inv.branchId) ?? ""}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatMoney(inv.grandTotal, inv.currency)}
                </TableCell>
                <TableCell>
                  <InvoiceStatusBadge status={inv.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Pagination
        page={query.page}
        pages={pages}
        href={(page) => invoicesHref({ ...filters, page })}
        previousLabel="Newer"
        nextLabel="Older"
        total={`${result.total.toLocaleString("en-IN")} invoices`}
      />
    </div>
  );
}

export default function InvoicesPage(props: PageProps<"/invoices">) {
  return (
    <PageContainer>
      <PageHeader
        title="Invoices"
        actions={
          <Suspense>
            <InvoiceActions />
          </Suspense>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <Invoices searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
