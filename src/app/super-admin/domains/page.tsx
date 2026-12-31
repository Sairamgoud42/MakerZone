import { CircleCheck, Clock, Globe, SearchX, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DomainStatusBadge } from "@/components/domains/domain-status";
import { EmptyState } from "@/components/shared/empty-state";
import { FilterTabs } from "@/components/shared/filter-tabs";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { StatCard } from "@/components/shared/stat-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { adminDomainsQuerySchema, type AdminDomainFilter } from "@/modules/tenants";
import { adminListDomains } from "@/modules/tenants/server";

import { indiaDateTime } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";
import { DomainActions } from "./domain-actions";

export const metadata: Metadata = { title: "Custom domains" };

type Filters = { status?: AdminDomainFilter; q?: string; page?: number };

/** A link to this list with some filters changed. */
function href({ status, q, page }: Filters) {
  const params = new URLSearchParams();
  if (status && status !== "all") params.set("status", status);
  if (q) params.set("q", q);
  if (page && page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/domains?${query}` : "/domains";
}

const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);

const TABS: [AdminDomainFilter, string][] = [
  ["all", "All"],
  ["problems", "Problems"],
  ["pending_verification", "Waiting for TXT"],
  ["ssl_pending", "Connecting"],
  ["active", "Working"],
  ["inactive", "Not in use"],
];

/** Every business's custom domains: those with problems first (Task 12.4). */
async function Domains({
  searchParams,
}: {
  searchParams: PageProps<"/super-admin/domains">["searchParams"];
}) {
  const ctx = await requireAdminPage();
  const raw = await searchParams;
  const parsed = adminDomainsQuerySchema.safeParse({
    status: one(raw.status),
    q: one(raw.q),
    page: one(raw.page),
  });
  const query = parsed.success ? parsed.data : adminDomainsQuerySchema.parse({});
  const status = query.status ?? "all";
  const result = await adminListDomains(ctx.client, query);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const filters: Filters = { status, q: query.q };
  const number = new Intl.NumberFormat("en-IN");

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard
          label="Working"
          icon={CircleCheck}
          value={number.format(result.counts.active)}
          note="Serving their business's site"
        />
        <StatCard
          label="Connecting"
          icon={Clock}
          value={number.format(result.counts.waiting)}
          note="Verified, waiting for DNS or HTTPS"
        />
        <StatCard
          label="Waiting for TXT"
          icon={Globe}
          value={number.format(result.counts.pending)}
          note="Not verified yet"
        />
        <StatCard
          label="Problems"
          icon={TriangleAlert}
          value={number.format(result.counts.problems)}
          status={result.counts.problems > 0 ? "warning" : "good"}
          note={result.counts.problems > 0 ? "Failing checks or not in use" : "None"}
        />
      </div>

      <FilterTabs
        label="Which domains"
        items={TABS.map(([value, label]) => ({
          href: href({ ...filters, status: value }),
          label,
          current: status === value,
        }))}
      />

      {/* Plain GET form: filters live in the URL, so they can be shared and bookmarked. */}
      <form className="flex flex-wrap items-end gap-3" role="search">
        {status !== "all" && <input type="hidden" name="status" value={status} />}
        <label className="flex min-w-64 flex-1 flex-col gap-1.5 text-sm">
          Search
          <Input name="q" defaultValue={query.q ?? ""} placeholder="Domain or business" />
        </label>
        <Button type="submit">Search</Button>
        {query.q && (
          <Button asChild variant="ghost">
            <Link href={href({ status })}>Clear</Link>
          </Button>
        )}
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={query.q ? SearchX : Globe}>
          {query.q
            ? "No domains match."
            : status === "all"
              ? "No business has added its own domain yet."
              : "No domains here."}
        </EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              {["Domain", "Business", "Status", "Last checked", ""].map((h, i) => (
                <TableHead key={h || i} scope="col">
                  {h || <span className="sr-only">Actions</span>}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((d) => (
              <TableRow key={d.id}>
                <TableCell>
                  <span className="font-mono text-sm break-all">{d.hostname}</span>
                  {d.isPrimary && <div className="text-xs text-muted-foreground">Main address</div>}
                  {d.lastError && (
                    <div className="max-w-md text-xs text-muted-foreground">{d.lastError}</div>
                  )}
                </TableCell>
                <TableCell>
                  <Link href={`/tenants/${d.business.id}`} className="hover:underline">
                    {d.business.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">{d.business.slug}</div>
                </TableCell>
                <TableCell>
                  <DomainStatusBadge status={d.status} />
                  {d.failedChecks > 0 && (
                    <div className="text-xs text-muted-foreground">
                      {d.failedChecks} failed {d.failedChecks === 1 ? "check" : "checks"}
                    </div>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                  {d.lastCheckedAt ? indiaDateTime.format(new Date(d.lastCheckedAt)) : "Not yet"}
                </TableCell>
                <TableCell className="text-right">
                  <DomainActions
                    id={d.id}
                    hostname={d.hostname}
                    business={d.business.name}
                    removing={d.status === "removing"}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Pagination
        page={query.page ?? 1}
        pages={pages}
        href={(page) => href({ ...filters, page })}
      />
    </>
  );
}

export default function AdminDomainsPage({ searchParams }: PageProps<"/super-admin/domains">) {
  return (
    <PageContainer>
      <PageHeader
        title="Custom domains"
        description="Every business's own domains. Failing ones come first. Checks run every 10 minutes; times are India time."
      />
      <Suspense fallback={<TableSkeleton />}>
        <Domains searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}
