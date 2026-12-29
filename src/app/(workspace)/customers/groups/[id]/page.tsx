import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
    <ul className="divide-y rounded-lg border" aria-label={label}>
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
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{group.name}</h1>
        <p className="text-sm text-muted-foreground">
          {members.total.toLocaleString("en-IN")} {members.total === 1 ? "customer" : "customers"}
        </p>
      </div>
      {canChange && (
        <section className="flex flex-col gap-3" aria-label="Add customers">
          <form
            action={`/customers/groups/${id}`}
            role="search"
            className="flex w-full max-w-md gap-2"
          >
            <Input
              name="find"
              type="search"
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
        <h2 className="font-medium">In this group</h2>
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
        {pages > 1 && (
          <nav aria-label="Pages" className="flex items-center gap-4 text-sm">
            {query.page > 1 && (
              <Link href={`/customers/groups/${id}?page=${query.page - 1}`} className="underline">
                ← Previous
              </Link>
            )}
            <span className="text-muted-foreground">
              Page {query.page} of {pages}
            </span>
            {query.page < pages && (
              <Link href={`/customers/groups/${id}?page=${query.page + 1}`} className="underline">
                Next →
              </Link>
            )}
          </nav>
        )}
      </section>
      {active && ctx.permissions.has("crm.note.update") && (
        <GroupNameForm key={group.name} group={group} />
      )}
      {active && ctx.permissions.has("crm.note.delete") && (
        <div>
          <DeleteGroup group={group} />
        </div>
      )}
    </>
  );
}

export default function GroupPage(props: PageProps<"/customers/groups/[id]">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link
        href="/customers/groups"
        className="text-sm text-muted-foreground hover:text-foreground"
      >
        ← Customer groups
      </Link>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Group {...props} />
      </Suspense>
    </div>
  );
}
