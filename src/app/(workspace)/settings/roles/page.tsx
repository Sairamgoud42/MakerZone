import type { Metadata } from "next";
import { ChevronRight, Lock, Plus } from "lucide-react";
import Link from "next/link";
import { cache, Suspense } from "react";

import { StatusBadge } from "@/components/shared/status-badge";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { CUSTOM_ROLES_MAX, groupPermissions, resourceLabel } from "@/modules/tenants";
import { listRoles, type Role } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { DeleteRole } from "./delete-role";

interface Can {
  create: boolean;
  update: boolean;
  delete: boolean;
}

export const metadata: Metadata = { title: "Roles" };

function RoleCard({ role, can }: { role: Role; can: Can }) {
  const groups = groupPermissions(role.permissions.map((p) => p.key));
  const own = new Set(role.permissions.filter((p) => p.scope === "own").map((p) => p.key));

  return (
    <details className="group overflow-hidden rounded-xl border bg-card">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 p-4 outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        <span className="flex flex-col gap-0.5">
          <span className="flex items-center gap-2 font-medium">
            {role.name}
            {role.isLocked && (
              <Lock aria-label="Cannot be changed" className="size-3.5 text-muted-foreground" />
            )}
            {!role.isSystem && <StatusBadge tone="neutral">Custom</StatusBadge>}
          </span>
          {role.description && (
            <span className="text-sm text-muted-foreground">{role.description}</span>
          )}
        </span>
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>
            {role.memberCount} {role.memberCount === 1 ? "member" : "members"} ·{" "}
            {role.permissions.length} permissions
          </span>
          <ChevronRight
            aria-hidden
            className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
        </span>
      </summary>
      <div className="flex flex-col gap-4 border-t p-4">
        {(can.create || (!role.isSystem && (can.update || can.delete))) && (
          <div className="flex flex-wrap gap-2">
            {!role.isSystem && can.update && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/settings/roles/${role.id}`}>
                  Change<span className="sr-only"> {role.name}</span>
                </Link>
              </Button>
            )}
            {can.create && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/settings/roles/new?from=${role.id}`}>
                  Copy<span className="sr-only"> {role.name}</span> into a new role
                </Link>
              </Button>
            )}
            {!role.isSystem && can.delete && <DeleteRole role={role} />}
          </div>
        )}
        {groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">No permissions.</p>
        ) : (
          groups.map((group) => (
            <div key={group.module} className="flex flex-col gap-1.5">
              <h3 className="text-sm font-medium">{group.moduleName}</h3>
              <ul className="flex flex-col gap-1 text-sm">
                {group.resources.map(({ resource, actions }) => (
                  <li key={resource} className="flex flex-wrap items-baseline gap-2">
                    <span className="w-40 shrink-0 text-muted-foreground">
                      {resourceLabel(resource)}
                    </span>
                    <span className="flex flex-wrap gap-1">
                      {actions.map((action) => {
                        const ownOnly = own.has(`${group.module}.${resource}.${action}`);
                        return (
                          <span
                            key={action}
                            className="rounded-md border bg-muted/40 px-1.5 py-0.5 text-xs"
                          >
                            {action}
                            {ownOnly && <span className="text-muted-foreground"> (own)</span>}
                          </span>
                        );
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </div>
    </details>
  );
}

const loadRoles = cache(async () => {
  const ctx = await requireWorkspacePage("/settings/roles");
  return listRoles(ctx.client, ctx.tenant.id);
});

const customRoles = (roles: Role[]) => roles.filter((r) => !r.isSystem).length;

async function RoleActions() {
  const ctx = await requireWorkspacePage("/settings/roles");
  if (
    !ctx.permissions.has("business_admin.role.view") ||
    !ctx.permissions.has("business_admin.role.create")
  ) {
    return null;
  }
  if (customRoles(await loadRoles()) >= CUSTOM_ROLES_MAX) return null;
  return (
    <Button asChild>
      <Link href="/settings/roles/new">
        <Plus aria-hidden />
        New role
      </Link>
    </Button>
  );
}

async function Roles() {
  const ctx = await requireWorkspacePage("/settings/roles");
  if (!ctx.permissions.has("business_admin.role.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the roles of this business.
      </p>
    );
  }
  const roles = await loadRoles();
  const can: Can = {
    create: ctx.permissions.has("business_admin.role.create"),
    update: ctx.permissions.has("business_admin.role.update"),
    delete: ctx.permissions.has("business_admin.role.delete"),
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-2xl text-sm text-muted-foreground">
        A role decides what someone can do; their branches decide where. People can hold several
        roles. Give roles from{" "}
        <Link href="/settings/users" className="underline underline-offset-4">
          Users
        </Link>
        . System roles come with MakerZone and can&apos;t be changed, but you can copy one into a
        role of your own and change that. A business can have up to {CUSTOM_ROLES_MAX} roles of its
        own.
      </p>
      {can.create && customRoles(roles) >= CUSTOM_ROLES_MAX && (
        <p className="text-sm text-muted-foreground">
          You have {CUSTOM_ROLES_MAX} roles of your own, the most a business can have.
        </p>
      )}
      <div className="flex flex-col gap-3">
        {roles.map((role) => (
          <RoleCard key={role.id} role={role} can={can} />
        ))}
      </div>
    </div>
  );
}

export default function RolesPage() {
  return (
    <PageContainer>
      <PageHeader
        help="settings.roles"
        title="Roles"
        actions={
          <Suspense>
            <RoleActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Roles />
      </Suspense>
    </PageContainer>
  );
}
