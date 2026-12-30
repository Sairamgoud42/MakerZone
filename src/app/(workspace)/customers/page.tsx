import { Plus, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Pagination } from "@/components/shared/pagination";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState } from "@/components/shared/empty-state";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { UpgradeYourPlan } from "@/components/shared/upgrade-link";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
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

/** The CRM's lists of customers, import and export, and adding one. */
async function CustomerActions() {
  const ctx = await requireWorkspacePage("/customers");
  if (!ctx.permissions.has("core.customer.view")) return null;
  const links = [];
  if (ctx.enabledModules.has("crm") && ctx.permissions.has("crm.note.view")) {
    links.push(
      { href: "/customers/tags", label: "Tags" },
      { href: "/customers/groups", label: "Groups" },
      { href: "/customers/feedback", label: "Feedback" },
      { href: "/customers/reminders", label: "Birthdays and reminders" },
    );
  }
  if (
    ctx.permissions.has("core.import_export.view") ||
    ctx.permissions.has("core.import_export.export")
  ) {
    links.push({ href: "/import-export?entity=customers", label: "Import / export" });
  }
  const { hard } = limitFor(ctx, "customers");
  const atLimit = hard !== null && (ctx.usage.customers ?? 0) >= hard;
  const canCreate = ctx.tenant.status === "active" && ctx.permissions.has("core.customer.create");
  return (
    <>
      {links.map((link) => (
        <Button key={link.href} asChild size="sm" variant="outline">
          <Link href={link.href}>{link.label}</Link>
        </Button>
      ))}
      {canCreate &&
        (atLimit ? (
          <span className="text-sm text-muted-foreground">
            Customer limit reached.{" "}
            <UpgradeYourPlan canSeePlan={ctx.permissions.has("business_admin.subscription.view")} />{" "}
            to add more.
          </span>
        ) : (
          <Button asChild size="sm">
            <Link href="/customers/new">
              <Plus aria-hidden />
              Add customer
            </Link>
          </Button>
        ))}
    </>
  );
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

  return (
    <div className="flex flex-col gap-4">
      {params.deleted === "1" && (
        <p role="status" className="rounded-xl border bg-card p-3 text-sm">
          Customer deleted.
        </p>
      )}
      <form action="/customers" role="search" className="flex w-full max-w-2xl flex-wrap gap-2">
        <SearchInput
          className="min-w-48 flex-1 basis-56"
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="Name, phone, email or code"
          aria-label="Search customers"
        />
        {tags.length > 0 && (
          <NativeSelect name="tag" defaultValue={tag?.id ?? ""} aria-label="Tag">
            <NativeSelectOption value="">Any tag</NativeSelectOption>
            {tags.map((t) => (
              <NativeSelectOption key={t.id} value={t.id}>
                {t.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
        {groups.length > 0 && (
          <NativeSelect name="group" defaultValue={group?.id ?? ""} aria-label="Group">
            <NativeSelectOption value="">Any group</NativeSelectOption>
            {groups.map((g) => (
              <NativeSelectOption key={g.id} value={g.id}>
                {g.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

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
        <EmptyState icon={Users}>
          {query.q
            ? "No customer matches. Check the spelling, or search by phone number."
            : tag
              ? "No customer has this tag."
              : group
                ? "No customer in this group."
                : "No customers yet. Add your first customer, or they will appear here as they book."}
        </EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Name</TableHead>
              <TableHead scope="col">Phone</TableHead>
              <TableHead scope="col" className="hidden sm:table-cell">
                Email
              </TableHead>
              <TableHead scope="col" className="hidden md:table-cell">
                Code
              </TableHead>
              {showTags && (
                <TableHead scope="col" className="hidden lg:table-cell">
                  Tags
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((c) => (
              <TableRow key={c.id}>
                <TableCell>
                  <Link href={`/customers/${c.id}`} className="font-medium hover:underline">
                    {c.fullName}
                  </Link>
                </TableCell>
                <TableCell className="whitespace-nowrap">{formatPhone(c.phone) || "—"}</TableCell>
                <TableCell className="hidden sm:table-cell">{c.email ?? "—"}</TableCell>
                <TableCell className="hidden font-mono text-xs whitespace-nowrap md:table-cell">
                  {c.code ?? ""}
                </TableCell>
                {showTags && (
                  <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">
                    {c.tags?.join(", ")}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Pagination
        page={query.page}
        pages={pages}
        href={(page) => pageHref(query.q, tag?.id, group?.id, page)}
      />
    </div>
  );
}

export default function CustomersPage(props: PageProps<"/customers">) {
  return (
    <PageContainer>
      <PageHeader
        title="Customers"
        actions={
          <Suspense>
            <CustomerActions />
          </Suspense>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <Customers searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
