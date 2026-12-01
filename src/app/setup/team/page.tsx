import type { Metadata } from "next";
import { Suspense } from "react";

import { listInvitableRoles, listInvitations } from "@/modules/tenants/server";

import { StepButtons } from "../_components/step-buttons";
import { StepLoading, StepShell } from "../_components/step-shell";
import { requireSetupPage } from "../_lib/require-setup";
import { InviteForm } from "./invite-form";

export const metadata: Metadata = { title: "Invite your team" };

async function TeamStep() {
  const { ctx } = await requireSetupPage();
  const canInvite = ctx.permissions.has("business_admin.user.create");
  const [roles, invitations] = await Promise.all([
    canInvite ? listInvitableRoles(ctx.client, ctx.tenant.id) : [],
    ctx.permissions.has("business_admin.user.view")
      ? listInvitations(ctx.client, ctx.tenant.id)
      : [],
  ]);
  const roleName = new Map(roles.map((role) => [role.id, role.name]));
  const pending = invitations.filter((i) => i.status === "pending");

  return (
    <StepShell
      slug="team"
      description="Invite the people who work with you. Each gets an email with a link to join. You can skip this and invite people later."
    >
      <div className="flex flex-col gap-6">
        {canInvite ? (
          <InviteForm roles={roles} />
        ) : (
          <p className="text-sm text-muted-foreground">
            Only people who can manage users can send invitations.
          </p>
        )}

        {pending.length > 0 && (
          <section aria-labelledby="invited" className="flex flex-col gap-2">
            <h2 id="invited" className="text-sm font-medium">
              Invited
            </h2>
            <ul className="flex flex-col divide-y rounded-lg border text-sm">
              {pending.map((invitation) => (
                <li key={invitation.id} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                  <span>{invitation.email}</span>
                  <span className="text-muted-foreground">
                    {invitation.roleIds.map((id) => roleName.get(id) ?? "Role").join(", ")}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <StepButtons step="team" canSkip={pending.length === 0} />
      </div>
    </StepShell>
  );
}

export default function TeamPage() {
  return (
    <Suspense fallback={<StepLoading />}>
      <TeamStep />
    </Suspense>
  );
}
