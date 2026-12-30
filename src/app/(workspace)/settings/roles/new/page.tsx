import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { listRoles } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../../_lib/require-workspace";
import { editorCatalogue } from "../catalogue";
import { RoleForm, type RoleFormValues } from "../role-form";

export const metadata: Metadata = { title: "New role" };

// /settings/roles/new, or ?from=<role id> to start from a copy of a role (Task 11.8).
async function NewRole({ searchParams }: PageProps<"/settings/roles/new">) {
  const ctx = await requireWorkspacePage("/settings/roles/new");
  if (!ctx.permissions.has("business_admin.role.create")) notFound();
  const { from } = await searchParams;
  const source =
    typeof from === "string"
      ? (await listRoles(ctx.client, ctx.tenant.id)).find((r) => r.id === from)
      : undefined;

  // A copy keeps only what the member may give.
  const permissions = (source?.permissions ?? []).filter((p) => ctx.permissions.has(p.key));
  const left = (source?.permissions.length ?? 0) - permissions.length;
  const initial: RoleFormValues = {
    name: source ? `Copy of ${source.name}`.slice(0, 100) : "",
    description: source?.description ?? null,
    permissions,
  };

  return (
    <div className="flex flex-col gap-4">
      {source && (
        <p className="max-w-2xl text-sm text-muted-foreground">
          Starting from {source.name}.
          {left > 0 &&
            ` ${left} of its permissions ${left === 1 ? "isn't" : "aren't"} yours to give, so ${left === 1 ? "it was" : "they were"} left out.`}
        </p>
      )}
      <RoleForm
        initial={initial}
        catalogue={editorCatalogue(ctx, permissions)}
        held={[...ctx.permissions]}
      />
    </div>
  );
}

export default function NewRolePage(props: PageProps<"/settings/roles/new">) {
  return (
    <PageContainer>
      <PageHeader title="New role" breadcrumbs={[{ label: "Roles", href: "/settings/roles" }]} />
      <Suspense fallback={<CardSkeleton />}>
        <NewRole {...props} />
      </Suspense>
    </PageContainer>
  );
}
