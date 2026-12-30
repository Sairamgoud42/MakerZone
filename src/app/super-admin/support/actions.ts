"use server";

// Support tickets from the admin portal (Task 12.1). Same services as
// /api/v1/admin/support/tickets; any platform admin with MFA. Every change
// is in the ticket's history and the audit log.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { adminTicketChangesSchema, adminTicketReplySchema } from "@/modules/support";
import { adminReplyToTicket, adminUpdateTicket } from "@/modules/support/server";

import { requireAdminAction } from "../_lib/require-admin-action";

const ticketId = z.uuid();

export async function adminReplyTicketAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.support.reply", async () => {
    const ctx = await requireAdminAction();
    await adminReplyToTicket(ctx.client, ticketId.parse(id), adminTicketReplySchema.parse(values));
    refresh();
    return undefined;
  });
}

export async function adminUpdateTicketAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.support.update", async () => {
    const ctx = await requireAdminAction();
    await adminUpdateTicket(ctx.client, ticketId.parse(id), adminTicketChangesSchema.parse(values));
    refresh();
    return undefined;
  });
}
