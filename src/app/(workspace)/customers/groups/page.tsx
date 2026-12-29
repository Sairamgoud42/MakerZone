import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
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
        <EmptyState>No groups yet.</EmptyState>
      ) : (
        <ul className="divide-y rounded-xl border bg-card" aria-label="Groups">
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
    <PageContainer>
      <PageHeader
        title="Customer groups"
        description={
          <>Lists of customers you put together yourself, such as &ldquo;Brides 2027&rdquo;.</>
        }
        breadcrumbs={[{ label: "Customers", href: "/customers" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <Groups />
      </Suspense>
    </PageContainer>
  );
}
