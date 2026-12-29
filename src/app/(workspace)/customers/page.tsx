import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { UpgradeYourPlan } from "@/components/shared/upgrade-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listCustomerGroups, listTags } from "@/modules/crm/server";
import { formatPhone, listCustomersQuerySchema } from "@/modules/customers";
import { searchCustomers } from "@/modules/customers/server";
import { limitFor } from "@/modules/tenants";

import { requireWorkspacePage } from "../_lib/require-workspace";

export const metadata: Metadata = { title: "Customers" };

function pageHref(
  q: string | undefined,
  tag: string | undefined,
  group: string | undefined,
  page: number,
) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (tag) params.set("tag", tag);
  if (group) params.set("group", group);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/customers?${query}` : "/customers";
}

const SELECT =
  "h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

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
  // Tags (Task 8.1) and groups (11.5): the CRM module's.
  const showTags = ctx.enabledModules.has("crm") && ctx.permissions.has("crm.note.view");
  const parsed = listCustomersQuerySchema.safeParse({
    q: typeof params.q === "string" ? params.q : undefined,
    page: typeof params.page === "string" ? params.page : undefined,
    tagId: showTags && typeof params.tag === "string" ? params.tag : undefined,
    groupId: showTags && typeof params.group === "string" ? params.group : undefined,
  });
  const query = parsed.success ? parsed.data : listCustomersQuerySchema.parse({});
  const [result, tags, groups] = await Promise.all([
    searchCustomers(ctx.client, ctx.tenant.id, query),
    showTags ? listTags(ctx.client, ctx.tenant.id) : [],
    showTags ? listCustomerGroups(ctx.client, ctx.tenant.id) : [],
  ]);
  const tag = tags.find((t) => t.id === query.tagId);
  const group = groups.find((g) => g.id === query.groupId);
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
          {tags.length > 0 && (
            <select name="tag" defaultValue={tag?.id ?? ""} aria-label="Tag" className={SELECT}>
              <option value="">Any tag</option>
              {tags.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          {groups.length > 0 && (
            <select
              name="group"
              defaultValue={group?.id ?? ""}
              aria-label="Group"
              className={SELECT}
            >
              <option value="">Any group</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          )}
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        {showTags && (
          <Link
            href="/customers/tags"
            className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            Tags
          </Link>
        )}
        {showTags && (
          <Link
            href="/customers/groups"
            className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            Groups
          </Link>
        )}
        {showTags && (
          <Link
            href="/customers/feedback"
            className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            Feedback
          </Link>
        )}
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
              Customer limit reached.{" "}
              <UpgradeYourPlan
                canSeePlan={ctx.permissions.has("business_admin.subscription.view")}
              />{" "}
              to add more.
            </span>
          ) : (
            <Button asChild size="sm">
              <Link href="/customers/new">Add customer</Link>
            </Button>
          ))}
      </div>

      <p className="text-sm text-muted-foreground">
        {query.q || tag || group ? (
          <>
            {result.total.toLocaleString("en-IN")} {result.total === 1 ? "match" : "matches"}
            {query.q && <> for &ldquo;{query.q}&rdquo;</>}
            {tag && <> tagged &ldquo;{tag.name}&rdquo;</>}
            {group && <> in &ldquo;{group.name}&rdquo;</>} ·{" "}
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
            : tag
              ? "No customer has this tag."
              : group
                ? "No customer in this group."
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
                {showTags && (
                  <th scope="col" className="hidden px-4 py-2 font-medium lg:table-cell">
                    Tags
                  </th>
                )}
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
                  {showTags && (
                    <td className="hidden px-4 py-2 text-xs text-muted-foreground lg:table-cell">
                      {c.tags?.join(", ")}
                    </td>
                  )}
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
              href={pageHref(query.q, tag?.id, group?.id, query.page - 1)}
              className="underline"
            >
              ← Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground">
            Page {query.page} of {pages}
          </span>
          {query.page < pages ? (
            <Link
              href={pageHref(query.q, tag?.id, group?.id, query.page + 1)}
              className="underline"
            >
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
