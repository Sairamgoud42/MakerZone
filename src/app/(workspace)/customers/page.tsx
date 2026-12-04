import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatPhone, listCustomersQuerySchema } from "@/modules/customers";
import { searchCustomers } from "@/modules/customers/server";
import { limitFor } from "@/modules/tenants";

import { requireWorkspacePage } from "../_lib/require-workspace";

export const metadata: Metadata = { title: "Customers" };

function pageHref(q: string | undefined, page: number) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/customers?${query}` : "/customers";
}

async function Customers({
  searchParams,
}: {
  searchParams: PageProps<"/customers">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/customers");
  if (!ctx.permissions.has("core.customer.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to customers.
      </p>
    );
  }
  const params = await searchParams;
  const parsed = listCustomersQuerySchema.safeParse({
    q: typeof params.q === "string" ? params.q : undefined,
    page: typeof params.page === "string" ? params.page : undefined,
  });
  const query = parsed.success ? parsed.data : listCustomersQuerySchema.parse({});
  const result = await searchCustomers(ctx.client, ctx.tenant.id, query);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));

  const used = ctx.usage.customers ?? 0;
  const { hard } = limitFor(ctx, "customers");
  const atLimit = hard !== null && used >= hard;
  const canCreate = ctx.tenant.status === "active" && ctx.permissions.has("core.customer.create");

  return (
    <div className="flex flex-col gap-4">
      {params.deleted === "1" && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          Customer deleted.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form action="/customers" role="search" className="flex w-full max-w-md gap-2">
          <Input
            name="q"
            type="search"
            defaultValue={query.q ?? ""}
            placeholder="Name, phone, email or code"
            aria-label="Search customers"
          />
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        {(ctx.permissions.has("core.import_export.view") ||
          ctx.permissions.has("core.import_export.export")) && (
          <Link
            href="/import-export?entity=customers"
            className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            Import / export
          </Link>
        )}
        {canCreate &&
          (atLimit ? (
            <span className="text-sm text-muted-foreground">
              Customer limit reached. Upgrade your plan to add more.
            </span>
          ) : (
            <Button asChild size="sm">
              <Link href="/customers/new">Add customer</Link>
            </Button>
          ))}
      </div>

      <p className="text-sm text-muted-foreground">
        {query.q ? (
          <>
            {result.total.toLocaleString("en-IN")} {result.total === 1 ? "match" : "matches"} for
            &ldquo;{query.q}&rdquo; ·{" "}
            <Link href="/customers" className="underline">
              Clear
            </Link>
          </>
        ) : (
          <>
            {used.toLocaleString("en-IN")} {used === 1 ? "customer" : "customers"}
            {hard !== null && <> of {hard.toLocaleString("en-IN")} on your plan</>}
          </>
        )}
      </p>

      {result.items.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          {query.q
            ? "No customer matches. Check the spelling, or search by phone number."
            : "No customers yet. Add your first customer, or they will appear here as they book."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Phone
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium sm:table-cell">
                  Email
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">
                  Code
                </th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((c) => (
                <tr key={c.id} className="border-t hover:bg-muted/30">
                  <td className="px-4 py-2">
                    <Link href={`/customers/${c.id}`} className="font-medium hover:underline">
                      {c.fullName}
                    </Link>
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">{formatPhone(c.phone) || "—"}</td>
                  <td className="hidden px-4 py-2 sm:table-cell">{c.email ?? "—"}</td>
                  <td className="hidden px-4 py-2 font-mono text-xs md:table-cell">
                    {c.code ?? ""}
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
            <Link href={pageHref(query.q, query.page - 1)} className="underline">
              ← Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground">
            Page {query.page} of {pages}
          </span>
          {query.page < pages ? (
            <Link href={pageHref(query.q, query.page + 1)} className="underline">
              Next →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}

export default function CustomersPage(props: PageProps<"/customers">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Customers</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Customers searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
