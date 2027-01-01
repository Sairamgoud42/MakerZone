import { Plus, Truck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { SearchInput } from "@/components/shared/search-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatPhone } from "@/modules/customers";
import {
  listSuppliersQuerySchema,
  paymentTermsLabel,
  type ListSuppliersQuery,
} from "@/modules/inventory";
import { listSuppliers, type Supplier } from "@/modules/inventory/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { inventoryUnavailable } from "../stock/_lib/access";

export const metadata: Metadata = { title: "Suppliers" };

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "all", label: "All" },
] as const;

function pageHref(query: ListSuppliersQuery, page: number): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.status !== "active") params.set("status", query.status);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/suppliers?${search}` : "/suppliers";
}

function SupplierRow({ supplier }: { supplier: Supplier }) {
  const contact = [supplier.contactPerson, formatPhone(supplier.phone), supplier.email]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 basis-48 flex-col">
        <span className="flex items-center gap-2">
          <Link href={`/suppliers/${supplier.id}`} className="font-medium hover:underline">
            {supplier.name}
          </Link>
          {!supplier.isActive && <Badge variant="secondary">Inactive</Badge>}
        </span>
        <span className="truncate text-sm text-muted-foreground">
          {[supplier.code, contact].filter(Boolean).join(" · ")}
        </span>
      </div>
      <div className="flex flex-col items-end text-sm text-muted-foreground">
        {supplier.gstin && <span className="font-mono text-xs">{supplier.gstin}</span>}
        {supplier.paymentTermsDays !== null && (
          <span>Pays: {paymentTermsLabel(supplier.paymentTermsDays)}</span>
        )}
      </div>
    </li>
  );
}

async function SupplierActions() {
  const ctx = await requireWorkspacePage("/suppliers");
  if (
    inventoryUnavailable(ctx, "inventory.purchase_order.create") ||
    ctx.tenant.status !== "active"
  ) {
    return null;
  }
  return (
    <Button asChild size="sm">
      <Link href="/suppliers/new">
        <Plus aria-hidden />
        Add supplier
      </Link>
    </Button>
  );
}

async function Suppliers({
  searchParams,
}: {
  searchParams: PageProps<"/suppliers">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/suppliers");
  const unavailable = inventoryUnavailable(ctx, "inventory.purchase_order.view");
  if (unavailable) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {unavailable}
      </p>
    );
  }
  const params = await searchParams;
  const parsed = listSuppliersQuerySchema.safeParse({
    q: typeof params.q === "string" && params.q.trim() ? params.q : undefined,
    status: typeof params.status === "string" ? params.status : undefined,
    page: typeof params.page === "string" ? params.page : undefined,
  });
  const query = parsed.success ? parsed.data : listSuppliersQuerySchema.parse({});
  const result = await listSuppliers(ctx.client, ctx.tenant.id, query);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const canCreate = ctx.permissions.has("inventory.purchase_order.create");

  return (
    <div className="flex flex-col gap-4">
      {params.deleted === "1" && (
        <p role="status" className="rounded-xl border bg-card p-3 text-sm">
          Supplier removed.
        </p>
      )}
      <form action="/suppliers" role="search" className="flex w-full max-w-2xl flex-wrap gap-2">
        <div className="min-w-48 flex-1">
          <SearchInput
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="Name, code, contact, phone, email or GSTIN"
            aria-label="Find a supplier"
          />
        </div>
        <select
          name="status"
          defaultValue={query.status}
          aria-label="Show"
          className="h-9 rounded-md border bg-background px-2 text-sm"
        >
          {STATUS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={Truck}>
          {query.q || query.status !== "active"
            ? "No supplier matches."
            : canCreate
              ? "No suppliers yet. Add who you buy from, with their GSTIN and payment terms."
              : "No suppliers yet."}
        </EmptyState>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {result.items.map((s) => (
            <SupplierRow key={s.id} supplier={s} />
          ))}
        </ul>
      )}

      <Pagination
        page={query.page}
        pages={pages}
        href={(page) => pageHref(query, page)}
        total={`${result.total.toLocaleString("en-IN")} suppliers`}
      />
    </div>
  );
}

export default function SuppliersPage(props: PageProps<"/suppliers">) {
  return (
    <PageContainer>
      <PageHeader
        title="Suppliers"
        actions={
          <Suspense>
            <SupplierActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Suppliers searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
