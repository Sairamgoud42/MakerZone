import type { Metadata } from "next";
import { Suspense } from "react";

import { UpgradeYourPlan } from "@/components/shared/upgrade-link";
import { listMemberSecurity } from "@/modules/auth/server";
import { limitFor } from "@/modules/tenants";
import {
  listBranches,
  listInvitableRoles,
  listInvitations,
  listMembers,
  listRoles,
} from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import type { AccessOptions } from "./access-fields";
import { EditAccessDialog } from "./edit-access-dialog";
import { InvitationRow } from "./invitation-row";
import { InviteDialog } from "./invite-dialog";
import { MemberRow } from "./member-row";

export const metadata: Metadata = { title: "Users" };

const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });

async function Users() {
  const ctx = await requireWorkspacePage("/settings/users");
  if (!ctx.permissions.has("business_admin.user.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the users of this business.
      </p>
    );
  }

  const active = ctx.tenant.status === "active";
  const canInvite = active && ctx.permissions.has("business_admin.user.create");
  const canRemove = active && ctx.permissions.has("business_admin.user.delete");
  const canChangeStatus = canRemove && ctx.membership.allBranches;
  const canEditAccess =
    active && ctx.permissions.has("business_admin.user.update") && ctx.membership.allBranches;

  const [members, invitations, branches, roles, rolesWithPermissions, twoStep] = await Promise.all([
    listMembers(ctx.client, ctx.tenant.id),
    listInvitations(ctx.client, ctx.tenant.id),
    listBranches(ctx.client, ctx.tenant.id, { includeInactive: true }),
    listInvitableRoles(ctx.client, ctx.tenant.id),
    ctx.permissions.has("business_admin.role.view")
      ? listRoles(ctx.client, ctx.tenant.id)
      : Promise.resolve(null),
    listMemberSecurity(ctx.client, ctx.tenant.id),
  ]);
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const roleName = new Map(roles.map((r) => [r.id, r.name]));
  const pending = invitations.filter((i) => i.status === "pending");

  const used = ctx.usage.users ?? 0;
  const { hard } = limitFor(ctx, "users");
  const atLimit = hard !== null && used >= hard;

  // Offer only roles the editor may give: never Owner, nothing they do not hold
  // themselves (the database refuses those anyway).
  const givable = rolesWithPermissions
    ? rolesWithPermissions
        .filter((r) => r.key !== "owner")
        .filter((r) => r.permissions.every((p) => ctx.permissions.has(p.key)))
        .map((r) => ({ id: r.id, key: r.key, name: r.name, description: r.description }))
    : roles;
  // A branch-scoped editor can only give their own branches.
  const options: AccessOptions = {
    roles: givable,
    branches: branches
      .filter((b) => b.isActive)
      .filter((b) => ctx.membership.allBranches || ctx.membership.branchIds.includes(b.id))
      .map((b) => ({ id: b.id, name: b.name })),
    canGiveAllBranches: ctx.membership.allBranches,
  };

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {used} active {used === 1 ? "user" : "users"}
          {hard !== null && <> of {hard} on your plan</>}
        </p>
        {canInvite &&
          (atLimit ? (
            <span className="text-sm text-muted-foreground">
              User limit reached.{" "}
              <UpgradeYourPlan
                canSeePlan={ctx.permissions.has("business_admin.subscription.view")}
              />{" "}
              or deactivate someone to invite more.
            </span>
          ) : (
            <InviteDialog
              options={options}
              defaultRoleIds={givable.filter((r) => r.key === "staff").map((r) => r.id)}
            />
          ))}
      </div>

      <section aria-labelledby="members" className="flex flex-col gap-3">
        <h2 id="members" className="font-heading text-lg font-semibold">
          Members
        </h2>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Roles
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Branches
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Last signed in
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Two-step sign-in
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  <span className="sr-only">Status and actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {members.map((member) => (
                <MemberRow
                  key={member.id}
                  member={{
                    id: member.id,
                    name: member.fullName || member.email,
                    email: member.fullName ? member.email : null,
                    roles: member.roles.map((r) => r.name).join(", ") || "—",
                    branches: member.allBranches
                      ? "All branches"
                      : member.branchIds.map((b) => branchName.get(b) ?? "Branch").join(", ") ||
                        "None",
                    lastSignIn: member.lastSignInAt
                      ? date.format(new Date(member.lastSignInAt))
                      : "Never",
                    twoStep: twoStep.get(member.id) ?? null,
                    status: member.status === "suspended" ? "suspended" : "active",
                    isOwner: member.isOwner,
                    isSelf: member.isSelf,
                  }}
                  canChangeStatus={canChangeStatus && !member.isOwner && !member.isSelf}
                  canReactivate={!atLimit}
                  editAccess={
                    canEditAccess && !member.isOwner && !member.isSelf ? (
                      <EditAccessDialog
                        memberId={member.id}
                        name={member.fullName || member.email}
                        current={{
                          roleIds: member.roles.map((r) => r.id),
                          allBranches: member.allBranches,
                          branchIds: member.branchIds,
                        }}
                        options={options}
                      />
                    ) : null
                  }
                />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="invitations" className="flex flex-col gap-3">
        <h2 id="invitations" className="font-heading text-lg font-semibold">
          Pending invitations
        </h2>
        {pending.length === 0 ? (
          <p className="text-sm text-muted-foreground">No invitations waiting.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border text-sm">
            {pending.map((invitation) => (
              <InvitationRow
                key={invitation.id}
                invitation={{
                  id: invitation.id,
                  email: invitation.email,
                  roles: invitation.roleIds.map((r) => roleName.get(r) ?? "Role").join(", "),
                  branches: invitation.allBranches
                    ? "All branches"
                    : invitation.branchIds.map((b) => branchName.get(b) ?? "Branch").join(", "),
                  expires: date.format(new Date(invitation.expiresAt)),
                }}
                canResend={canInvite}
                canRevoke={canRemove}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function UsersPage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Users</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Users />
      </Suspense>
    </div>
  );
}
