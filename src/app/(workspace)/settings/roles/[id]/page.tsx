import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/shared/page-header";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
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
    <div className="flex flex-col gap-6">
      <PageHeader
        title={role.name}
        breadcrumbs={[{ label: "Roles", href: "/settings/roles" }]}
        description={
          role.memberCount === 0
            ? "Nobody holds this role yet."
            : `${role.memberCount} ${role.memberCount === 1 ? "person holds" : "people hold"} this role. Changes apply to them straight away.`
        }
      />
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
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <EditRole {...props} />
      </Suspense>
    </PageContainer>
  );
}
