/**
 * Support tickets, for platform support (Task 12.1). With the platform
 * admin's client (any platform admin with MFA; the database checks): every
 * business's tickets, internal notes, replies, status, priority and who it
 * is assigned to. Each change is in the ticket's history and the audit log.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";

import {
  TICKET_PAGE_SIZE,
  type AdminListTicketsQuery,
  type AdminTicketChanges,
  type AdminTicketDetail,
  type AdminTicketPage,
  type AdminTicketReplyInput,
  type SupportAgent,
} from "../tickets";
import { supportError } from "./errors";
import {
  adminTicketDetailSchema,
  adminTicketListSchema,
  parse,
  supportAgentsSchema,
} from "./parse";

type Client = SupabaseClient<Database>;

/**
 * The support queue: overdue unanswered tickets first, then by when a reply
 * is due; done ones by latest activity. counts are of every ticket, whatever
 * the filters.
 */
export async function adminListTickets(
  client: Client,
  query: AdminListTicketsQuery,
): Promise<AdminTicketPage> {
  const { data, error } = await client.rpc("admin_list_support_tickets", {
    p_state: query.state,
    p_assigned: query.assigned,
    p_tenant_id: query.tenantId,
    p_search: query.q,
    p_limit: TICKET_PAGE_SIZE,
    p_offset: (query.page - 1) * TICKET_PAGE_SIZE,
  });
  if (error) throw supportError(error);
  const page = parse(adminTicketListSchema, data, "admin_list_support_tickets");
  return { ...page, page: query.page, pageSize: TICKET_PAGE_SIZE };
}

/** A ticket with everything, internal notes included. */
export async function adminGetTicket(client: Client, ticketId: string): Promise<AdminTicketDetail> {
  const { data, error } = await client.rpc("admin_support_ticket", { p_ticket_id: ticketId });
  if (error) throw supportError(error);
  return parse(adminTicketDetailSchema, data, "admin_support_ticket");
}

/**
 * A reply (the business is told) or an internal note (it never sees it). A
 * reply waits on the business unless `status` says otherwise. Returns the
 * message id.
 */
export async function adminReplyToTicket(
  client: Client,
  ticketId: string,
  input: AdminTicketReplyInput,
): Promise<string> {
  const { data, error } = await client.rpc("admin_reply_support_ticket", {
    p_ticket_id: ticketId,
    p_body: input.body,
    p_internal: input.internal,
    p_status: input.status,
  });
  if (error) throw supportError(error);
  return data;
}

/** Status, priority and who it is assigned to (a platform admin, or null). */
export async function adminUpdateTicket(
  client: Client,
  ticketId: string,
  changes: AdminTicketChanges,
): Promise<AdminTicketDetail> {
  const { data, error } = await client.rpc("admin_update_support_ticket", {
    p_ticket_id: ticketId,
    p_changes: {
      ...(changes.status !== undefined && { status: changes.status }),
      ...(changes.priority !== undefined && { priority: changes.priority }),
      ...(changes.assignedTo !== undefined && { assigned_to: changes.assignedTo }),
    },
  });
  if (error) throw supportError(error);
  return parse(adminTicketDetailSchema, data, "admin_update_support_ticket");
}

/** Who a ticket can be assigned to: the active platform admins. */
export async function listSupportAgents(client: Client): Promise<SupportAgent[]> {
  const { data, error } = await client.rpc("admin_support_agents");
  if (error) throw supportError(error);
  return parse(supportAgentsSchema, data, "admin_support_agents");
}
