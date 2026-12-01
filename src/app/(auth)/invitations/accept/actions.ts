"use server";

import { redirect } from "next/navigation";

import { runAction, type ActionResult } from "@/lib/http";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { dispatchSoon } from "@/modules/notifications/server";
import { invitationTokenSchema } from "@/modules/tenants";
import {
  acceptInvitation,
  previewInvitation,
  type InvitationPreview,
} from "@/modules/tenants/server";

export interface InvitationPageData {
  invitation: InvitationPreview;
  /** Email of the signed-in user, or null when signed out. */
  signedInEmail: string | null;
}

export async function loadInvitationAction(
  token: string,
): Promise<ActionResult<InvitationPageData>> {
  return runAction("invitations.preview", async () => {
    const input = invitationTokenSchema.parse({ token });
    const client = await createSupabaseServerClient();
    const [invitation, claims] = await Promise.all([
      previewInvitation(client, input.token),
      client.auth.getClaims(),
    ]);
    const email = claims.data?.claims.email;
    return { invitation, signedInEmail: typeof email === "string" ? email : null };
  });
}

export async function acceptInvitationAction(token: string): Promise<ActionResult> {
  const result = await runAction("invitations.accept", async () => {
    const input = invitationTokenSchema.parse({ token });
    await acceptInvitation(await createSupabaseServerClient(), input.token);
    dispatchSoon(); // tells the inviter
    return undefined;
  });
  if (result.ok) redirect("/?joined=1");
  return result;
}
