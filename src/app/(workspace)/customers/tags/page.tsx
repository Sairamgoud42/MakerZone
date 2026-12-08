import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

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
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/customers" className="text-sm text-muted-foreground hover:text-foreground">
        ← Customers
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Customer tags</h1>
        <p className="text-sm text-muted-foreground">
          Tags are added from a customer&apos;s page. Renaming or deleting one here changes it for
          every customer who has it.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Tags />
      </Suspense>
    </div>
  );
}
