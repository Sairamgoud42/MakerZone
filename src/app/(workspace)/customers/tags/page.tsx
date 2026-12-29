import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { listTags } from "@/modules/crm/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { TagsManager } from "./tags-manager";

export const metadata: Metadata = { title: "Customer tags" };

async function Tags() {
  const ctx = await requireWorkspacePage("/customers/tags");
  if (!ctx.enabledModules.has("crm") || !ctx.permissions.has("crm.note.view")) notFound();
  const active = ctx.tenant.status === "active";
  const tags = await listTags(ctx.client, ctx.tenant.id);
  return (
    <TagsManager
      tenantId={ctx.tenant.id}
      initial={tags}
      canRename={active && ctx.permissions.has("crm.note.update")}
      canDelete={active && ctx.permissions.has("crm.note.delete")}
    />
  );
}

export default function TagsPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Customer tags"
        description={
          <>
            Tags are added from a customer&apos;s page. Renaming or deleting one here changes it for
            every customer who has it.
          </>
        }
        breadcrumbs={[{ label: "Customers", href: "/customers" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <Tags />
      </Suspense>
    </PageContainer>
  );
}
