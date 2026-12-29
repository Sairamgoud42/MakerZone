import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { listCustomerGroups } from "@/modules/crm/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { GroupNameForm } from "./group-controls";

export const metadata: Metadata = { title: "Customer groups" };

async function Groups() {
  const ctx = await requireWorkspacePage("/customers/groups");
  if (!ctx.enabledModules.has("crm") || !ctx.permissions.has("crm.note.view")) notFound();
  const groups = await listCustomerGroups(ctx.client, ctx.tenant.id);
  return (
    <>
      {ctx.tenant.status === "active" && ctx.permissions.has("crm.note.create") && (
        <GroupNameForm />
      )}
      {groups.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          No groups yet.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border" aria-label="Groups">
          {groups.map((g) => (
            <li key={g.id} className="flex justify-between gap-3 px-4 py-3 text-sm">
              <Link href={`/customers/groups/${g.id}`} className="font-medium hover:underline">
                {g.name}
              </Link>
              <span className="text-muted-foreground">
                {g.customerCount.toLocaleString("en-IN")}{" "}
                {g.customerCount === 1 ? "customer" : "customers"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function GroupsPage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/customers" className="text-sm text-muted-foreground hover:text-foreground">
        ← Customers
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Customer groups</h1>
        <p className="text-sm text-muted-foreground">
          Lists of customers you put together yourself, such as &ldquo;Brides 2027&rdquo;.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Groups />
      </Suspense>
    </div>
  );
}
