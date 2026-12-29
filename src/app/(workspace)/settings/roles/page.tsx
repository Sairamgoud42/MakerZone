import type { Metadata } from "next";
import { Lock } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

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
    <details className="group rounded-lg border bg-card">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 p-4">
        <span className="flex flex-col gap-0.5">
          <span className="flex items-center gap-2 font-medium">
            {role.name}
            {role.isLocked && (
              <Lock aria-label="Cannot be changed" className="size-3.5 text-muted-foreground" />
            )}
            {!role.isSystem && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal">Custom</span>
            )}
          </span>
          {role.description && (
            <span className="text-sm text-muted-foreground">{role.description}</span>
          )}
        </span>
        <span className="text-sm text-muted-foreground">
          {role.memberCount} {role.memberCount === 1 ? "member" : "members"} ·{" "}
          {role.permissions.length} permissions
          <span className="ml-2 inline-block transition-transform group-open:rotate-90" aria-hidden>
            ›
          </span>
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
                          <span key={action} className="rounded border px-1.5 py-0.5 text-xs">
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

async function Roles() {
  const ctx = await requireWorkspacePage("/settings/roles");
  if (!ctx.permissions.has("business_admin.role.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the roles of this business.
      </p>
    );
  }
  const roles = await listRoles(ctx.client, ctx.tenant.id);
  const can: Can = {
    create: ctx.permissions.has("business_admin.role.create"),
    update: ctx.permissions.has("business_admin.role.update"),
    delete: ctx.permissions.has("business_admin.role.delete"),
  };
  const custom = roles.filter((r) => !r.isSystem).length;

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
      {can.create && (
        <div>
          {custom < CUSTOM_ROLES_MAX ? (
            <Button asChild>
              <Link href="/settings/roles/new">New role</Link>
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">
              You have {CUSTOM_ROLES_MAX} roles of your own, the most a business can have.
            </p>
          )}
        </div>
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
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Roles</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Roles />
      </Suspense>
    </div>
  );
}
