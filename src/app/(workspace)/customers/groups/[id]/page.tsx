import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { Pagination } from "@/components/shared/pagination";
import { SearchInput } from "@/components/shared/search-input";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { isAppError } from "@/lib/errors";
import { getCustomerGroup } from "@/modules/crm/server";
import { formatPhone, listCustomersQuerySchema } from "@/modules/customers";
import { searchCustomers, type CustomerSummary } from "@/modules/customers/server";

import { requireWorkspacePage } from "../../../_lib/require-workspace";
import { DeleteGroup, GroupNameForm, MemberButton } from "../group-controls";

export const metadata: Metadata = { title: "Customer group" };

function Rows({
  label,
  customers,
  groupId,
  action,
}: {
  label: string;
  customers: CustomerSummary[];
  groupId: string;
  action: "add" | "remove" | null;
}) {
  return (
    <ul className="divide-y rounded-xl border bg-card" aria-label={label}>
      {customers.map((c) => (
        <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
          <span>
            <Link href={`/customers/${c.id}`} className="font-medium hover:underline">
              {c.fullName}
            </Link>{" "}
            <span className="text-muted-foreground">{formatPhone(c.phone)}</span>
          </span>
          {action && (
            <MemberButton
              groupId={groupId}
              customer={{ id: c.id, name: c.fullName }}
              action={action}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

/** ?page= pages through who is in it; ?find= looks for customers to add. */
async function Group({ params, searchParams }: PageProps<"/customers/groups/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/customers/groups/${id}`);
  if (
    !ctx.enabledModules.has("crm") ||
    !ctx.permissions.has("crm.note.view") ||
    !ctx.permissions.has("core.customer.view") ||
    !z.uuid().safeParse(id).success
  ) {
    notFound();
  }
  let group;
  try {
    group = await getCustomerGroup(ctx.client, ctx.tenant.id, id);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  const active = ctx.tenant.status === "active";
  const canChange = active && ctx.permissions.has("crm.note.create");
  const search = await searchParams;
  const parsed = listCustomersQuerySchema.safeParse({ groupId: id, page: search.page });
  const query = parsed.success ? parsed.data : listCustomersQuerySchema.parse({ groupId: id });
  const finding = listCustomersQuerySchema.safeParse({ q: search.find, pageSize: 10 });
  const find = canChange && finding.success ? finding.data.q : undefined;
  const [members, found] = await Promise.all([
    searchCustomers(ctx.client, ctx.tenant.id, query),
    find && finding.success ? searchCustomers(ctx.client, ctx.tenant.id, finding.data) : null,
  ]);
  const pages = Math.max(1, Math.ceil(members.total / members.pageSize));

  return (
    <>
      <PageHeader
        title={group.name}
        breadcrumbs={[
          { label: "Customers", href: "/customers" },
          { label: "Customer groups", href: "/customers/groups" },
        ]}
        actions={active && ctx.permissions.has("crm.note.delete") && <DeleteGroup group={group} />}
        description={
          <>
            {members.total.toLocaleString("en-IN")} {members.total === 1 ? "customer" : "customers"}
          </>
        }
      />
      {canChange && (
        <section className="flex flex-col gap-3" aria-label="Add customers">
          <form
            action={`/customers/groups/${id}`}
            role="search"
            className="flex w-full max-w-md gap-2"
          >
            <SearchInput
              name="find"
              defaultValue={find ?? ""}
              placeholder="Name, phone or email"
              aria-label="Find a customer to add"
            />
            <Button type="submit" variant="outline">
              Find
            </Button>
          </form>
          {found &&
            (found.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">No customer matches.</p>
            ) : (
              <Rows label="Customers found" customers={found.items} groupId={id} action="add" />
            ))}
        </section>
      )}
      <section className="flex flex-col gap-3" aria-label="In this group">
        <h2 className="font-heading text-lg font-semibold">In this group</h2>
        {members.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody yet.</p>
        ) : (
          <Rows
            label="Customers in this group"
            customers={members.items}
            groupId={id}
            action={canChange ? "remove" : null}
          />
        )}
        <Pagination
          page={query.page}
          pages={pages}
          href={(page) => `/customers/groups/${id}?page=${page}`}
        />
      </section>
      {active && ctx.permissions.has("crm.note.update") && (
        <GroupNameForm key={group.name} group={group} />
      )}
    </>
  );
}

export default function GroupPage(props: PageProps<"/customers/groups/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <Group {...props} />
      </Suspense>
    </PageContainer>
  );
}
