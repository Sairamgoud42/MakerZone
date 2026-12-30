/**
 * Support tickets, for the business (Task 12.1). With the caller's client; the
 * database checks who may do what:
 *
 *   support.ticket.create  opens tickets and replies to them
 *   support.ticket.view    sees the tickets one opened
 *   support.ticket.update  sees all the business's tickets, closes and rates any
 *
 * Support's internal notes never reach the business; support's replies are
 * signed "MakerZone support".
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";

import {
  TICKET_PAGE_SIZE,
  type CreateTicketInput,
  type ListTicketsQuery,
  type TicketDetail,
  type TicketPage,
  type TicketRatingInput,
  type TicketReplyInput,
  type TicketSummary,
} from "../tickets";
import { supportError } from "./errors";
import { parse, ticketDetailSchema, ticketListSchema } from "./parse";

type Client = SupabaseClient<Database>;

/** The caller's tickets (all the business's with support.ticket.update), latest activity first. */
export async function listTickets(
  client: Client,
  tenantId: string,
  query: ListTicketsQuery,
): Promise<TicketPage<TicketSummary>> {
  const { data, error } = await client.rpc("list_support_tickets", {
    p_tenant_id: tenantId,
    p_state: query.state,
    p_limit: TICKET_PAGE_SIZE,
    p_offset: (query.page - 1) * TICKET_PAGE_SIZE,
  });
  if (error) throw supportError(error);
  const page = parse(ticketListSchema, data, "list_support_tickets");
  return { ...page, page: query.page, pageSize: TICKET_PAGE_SIZE };
}

export async function getTicket(
  client: Client,
  tenantId: string,
  ticketId: string,
): Promise<TicketDetail> {
  const { data, error } = await client.rpc("support_ticket", {
    p_tenant_id: tenantId,
    p_ticket_id: ticketId,
  });
  if (error) throw supportError(error);
  return parse(ticketDetailSchema, data, "support_ticket");
}

/** Opens a ticket with its first message. Returns its id. */
export async function createTicket(
  client: Client,
  tenantId: string,
  input: CreateTicketInput,
): Promise<string> {
  const { data, error } = await client.rpc("create_support_ticket", {
    p_tenant_id: tenantId,
    p_ticket: {
      category: input.category,
      priority: input.priority,
      subject: input.subject,
      body: input.body,
    },
  });
  if (error) throw supportError(error);
  return data;
}

/** A reply from the business; a resolved ticket opens again. Returns the message id. */
export async function replyToTicket(
  client: Client,
  tenantId: string,
  ticketId: string,
  input: TicketReplyInput,
): Promise<string> {
  const { data, error } = await client.rpc("reply_support_ticket", {
    p_tenant_id: tenantId,
    p_ticket_id: ticketId,
    p_body: input.body,
  });
  if (error) throw supportError(error);
  return data;
}

export async function closeTicket(client: Client, tenantId: string, ticketId: string) {
  const { error } = await client.rpc("close_support_ticket", {
    p_tenant_id: tenantId,
    p_ticket_id: ticketId,
  });
  if (error) throw supportError(error);
}

/** Once it is resolved or closed; a later rating replaces it. */
export async function rateTicket(
  client: Client,
  tenantId: string,
  ticketId: string,
  input: TicketRatingInput,
) {
  const { error } = await client.rpc("rate_support_ticket", {
    p_tenant_id: tenantId,
    p_ticket_id: ticketId,
    p_rating: input.comment
      ? { rating: input.rating, comment: input.comment }
      : { rating: input.rating },
  });
  if (error) throw supportError(error);
}
