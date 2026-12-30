"use server";

// Support tickets from the workspace (Task 12.1). Same guards and services as
// /api/v1/support/tickets; the database checks whose ticket it is. Whatever
// the subscription's state: a business whose plan lapsed may need help most.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { createTicketSchema, ticketRatingSchema, ticketReplySchema } from "@/modules/support";
import { closeTicket, createTicket, rateTicket, replyToTicket } from "@/modules/support/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const ticketId = z.uuid();

async function context(permission: "support.ticket.view" | "support.ticket.create") {
  const ctx = await getActionContext();
  requireAccess(ctx, { module: "support", permission, allowInactiveSubscription: true });
  return ctx;
}

/** Returns the new ticket's id, for the page to go to. */
export async function createTicketAction(values: unknown): Promise<ActionResult<string>> {
  return runAction("support.tickets.create", async () => {
    const input = createTicketSchema.parse(values);
    const ctx = await context("support.ticket.create");
    return createTicket(ctx.client, ctx.tenant.id, input);
  });
}

export async function replyTicketAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("support.tickets.reply", async () => {
    const input = ticketReplySchema.parse(values);
    const ctx = await context("support.ticket.create");
    await replyToTicket(ctx.client, ctx.tenant.id, ticketId.parse(id), input);
    refresh();
    return undefined;
  });
}

export async function closeTicketAction(id: string): Promise<ActionResult> {
  return runAction("support.tickets.close", async () => {
    const ctx = await context("support.ticket.view");
    await closeTicket(ctx.client, ctx.tenant.id, ticketId.parse(id));
    refresh();
    return undefined;
  });
}

export async function rateTicketAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("support.tickets.rate", async () => {
    const input = ticketRatingSchema.parse(values);
    const ctx = await context("support.ticket.view");
    await rateTicket(ctx.client, ctx.tenant.id, ticketId.parse(id), input);
    refresh();
    return undefined;
  });
}
