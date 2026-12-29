import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listTenantsQuerySchema, TENANT_STATUSES } from "@/modules/saas";
import { listTenants } from "@/modules/saas/server";

import { TenantStatusBadge } from "../_components/status-badge";
import { date, humanise } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";

export const metadata: Metadata = { title: "Businesses" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const selectClass =
  "h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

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
      <form className="flex flex-wrap items-end gap-2" role="search">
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
          <select name="status" defaultValue={query.status ?? ""} className={selectClass}>
            <option value="">All</option>
            {TENANT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanise(s)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit">Search</Button>
        {(query.search || query.status) && (
          <Button asChild variant="ghost">
            <Link href="/tenants">Clear</Link>
          </Button>
        )}
      </form>

      {page.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No businesses match.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                {["Business", "Owner", "Plan", "Members", "Status", "Signed up"].map((h) => (
                  <th key={h} scope="col" className="px-4 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {page.data.map((t) => (
                <tr key={t.id} className="border-t">
                  <td className="px-4 py-2">
                    <Link href={`/tenants/${t.id}`} className="font-medium hover:underline">
                      {t.displayName}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {t.slug} · {humanise(t.businessType)}
                    </div>
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">{t.ownerEmail ?? "—"}</td>
                  <td className="px-4 py-2">
                    {humanise(t.planKey)}
                    <div className="text-xs text-muted-foreground">
                      {humanise(t.subscriptionStatus)}
                      {t.subscriptionStatus === "trialing" && t.trialEndsAt
                        ? ` until ${date.format(new Date(t.trialEndsAt))}`
                        : ""}
                    </div>
                  </td>
                  <td className="px-4 py-2 tabular-nums">{t.memberCount}</td>
                  <td className="px-4 py-2">
                    <TenantStatusBadge status={t.status} />
                  </td>
                  <td className="px-4 py-2 text-muted-foreground tabular-nums">
                    {date.format(new Date(t.createdAt))}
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
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-10">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Businesses</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Businesses searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
