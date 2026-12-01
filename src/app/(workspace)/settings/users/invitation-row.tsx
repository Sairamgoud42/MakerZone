"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

import { resendInvitationAction, revokeInvitationAction } from "./actions";

export interface InvitationRowData {
  id: string;
  email: string;
  roles: string;
  branches: string;
  expires: string;
}

export function InvitationRow({
  invitation,
  canResend,
  canRevoke,
}: {
  invitation: InvitationRowData;
  canResend: boolean;
  canRevoke: boolean;
}) {
  const [pending, startTransition] = useTransition();

  const resend = () =>
    startTransition(async () => {
      const result = await resendInvitationAction(invitation.id);
      if (!result.ok) toast.error(result.error.message);
      else if (result.data.emailSent) toast.success(`A new link was sent to ${invitation.email}.`);
      else toast.warning("The invitation was renewed, but the email could not be sent.");
    });

  const revoke = () =>
    startTransition(async () => {
      const result = await revokeInvitationAction(invitation.id);
      if (result.ok) toast.success(`The invitation for ${invitation.email} was cancelled.`);
      else toast.error(result.error.message);
    });

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="flex flex-col">
        <span className="font-medium">{invitation.email}</span>
        <span className="text-xs text-muted-foreground">
          {invitation.roles} · {invitation.branches} · expires {invitation.expires}
        </span>
      </div>
      <div className="flex gap-2">
        {canResend && (
          <Button variant="outline" size="sm" disabled={pending} onClick={resend}>
            Resend
          </Button>
        )}
        {canRevoke && (
          <Button variant="ghost" size="sm" disabled={pending} onClick={revoke}>
            Cancel invitation
          </Button>
        )}
      </div>
    </li>
  );
}
