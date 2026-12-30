import type { Metadata } from "next";
import { SearchX } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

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
import { listTenantsQuerySchema, TENANT_STATUSES } from "@/modules/saas";
import { listTenants } from "@/modules/saas/server";

import { TenantStatusBadge } from "../_components/status-badge";
import { date, humanise } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";

export const metadata: Metadata = { title: "Businesses" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** A link to this list with some filters changed. */
function listHref(filters: { search?: string; status?: string; cursor?: string }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  const query = params.toString();
  return query ? `/tenants?${query}` : "/tenants";
}

async function Businesses({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdminPage();
  const raw = await searchParams;
  const parsed = listTenantsQuerySchema.safeParse({
    search: typeof raw.search === "string" ? raw.search : undefined,
    status: typeof raw.status === "string" && raw.status ? raw.status : undefined,
    cursor: typeof raw.cursor === "string" ? raw.cursor : undefined,
  });
  const query = parsed.success ? parsed.data : listTenantsQuerySchema.parse({});
  const page = await listTenants(ctx.client, query);

  return (
    <>
      {/* Plain GET form: filters live in the URL, so they can be shared and bookmarked. */}
      <form className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4" role="search">
        <label className="flex min-w-64 flex-1 flex-col gap-1.5 text-sm">
          Search
          <Input
            name="search"
            defaultValue={query.search ?? ""}
            placeholder="Name, address or owner email"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          Status
          <NativeSelect name="status" defaultValue={query.status ?? ""}>
            <NativeSelectOption value="">All</NativeSelectOption>
            {TENANT_STATUSES.map((s) => (
              <NativeSelectOption key={s} value={s}>
                {humanise(s)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <Button type="submit">Search</Button>
        {(query.search || query.status) && (
          <Button asChild variant="ghost">
            <Link href="/tenants">Clear</Link>
          </Button>
        )}
      </form>

      {page.data.length === 0 ? (
        <EmptyState icon={SearchX}>No businesses match.</EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              {["Business", "Owner", "Plan", "Members", "Status", "Signed up"].map((h) => (
                <TableHead key={h} scope="col">
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.data.map((t) => (
              <TableRow key={t.id}>
                <TableCell>
                  <Link href={`/tenants/${t.id}`} className="font-medium hover:underline">
                    {t.displayName}
                  </Link>
                  <div className="text-xs text-muted-foreground">
                    {t.slug} · {humanise(t.businessType)}
                  </div>
                </TableCell>
                <TableCell className="text-muted-foreground">{t.ownerEmail ?? "—"}</TableCell>
                <TableCell>
                  {humanise(t.planKey)}
                  <div className="text-xs text-muted-foreground">
                    {humanise(t.subscriptionStatus)}
                    {t.subscriptionStatus === "trialing" && t.trialEndsAt
                      ? ` until ${date.format(new Date(t.trialEndsAt))}`
                      : ""}
                  </div>
                </TableCell>
                <TableCell className="tabular-nums">{t.memberCount}</TableCell>
                <TableCell>
                  <TenantStatusBadge status={t.status} />
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                  {date.format(new Date(t.createdAt))}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <nav aria-label="Pages" className="flex gap-2">
        {query.cursor && (
          <Button asChild variant="outline" size="sm">
            <Link href={listHref({ search: query.search, status: query.status })}>First page</Link>
          </Button>
        )}
        {page.nextCursor && (
          <Button asChild variant="outline" size="sm">
            <Link
              href={listHref({
                search: query.search,
                status: query.status,
                cursor: page.nextCursor,
              })}
            >
              Next page
            </Link>
          </Button>
        )}
      </nav>
    </>
  );
}

export default function BusinessesPage({ searchParams }: PageProps<"/super-admin/tenants">) {
  return (
    <PageContainer>
      <PageHeader title="Businesses" />
      <Suspense fallback={<TableSkeleton />}>
        <Businesses searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}
