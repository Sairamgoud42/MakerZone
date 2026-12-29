import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { listRoles } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../../_lib/require-workspace";
import { editorCatalogue } from "../catalogue";
import { RoleForm } from "../role-form";

export const metadata: Metadata = { title: "Change role" };

// /settings/roles/{id}: a custom role's name, description and permissions (Task 11.8).
async function EditRole({ params }: PageProps<"/settings/roles/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/settings/roles/${id}`);
  if (!ctx.permissions.has("business_admin.role.update")) notFound();
  const role = (await listRoles(ctx.client, ctx.tenant.id)).find((r) => r.id === id);
  if (!role || role.isSystem) notFound();

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">{role.name}</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        {role.memberCount === 0
          ? "Nobody holds this role yet."
          : `${role.memberCount} ${role.memberCount === 1 ? "person holds" : "people hold"} this role. Changes apply to them straight away.`}
      </p>
      <RoleForm
        roleId={role.id}
        initial={{
          name: role.name,
          description: role.description,
          permissions: role.permissions,
        }}
        catalogue={editorCatalogue(ctx, role.permissions)}
        held={[...ctx.permissions]}
      />
    </div>
  );
}

export default function EditRolePage(props: PageProps<"/settings/roles/[id]">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <EditRole {...props} />
      </Suspense>
    </div>
  );
}
