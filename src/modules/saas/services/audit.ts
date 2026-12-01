/**
 * Audit log viewer across businesses (FR-SA-13), read-only. Through
 * admin_list_audit_logs(), which checks platform admin + MFA and records the
 * search itself (audit_log.viewed).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import type { ListAuditQuery } from "../validations";

type Client = SupabaseClient<Database>;

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1) + ".";
const ERRORS: DatabaseErrorOptions = {
  codes: {
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message) }),
    MZ011: (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message) }),
  },
};

const nullable = z.string().nullable();
const pageSchema = z
  .object({
    data: z.array(
      z.object({
        id: z.string(),
        occurred_at: z.string(),
        tenant_id: nullable,
        tenant_slug: nullable,
        tenant_name: nullable,
        actor_type: z.enum(["user", "platform_admin", "system", "api_key"]),
        actor_id: nullable,
        actor_email: nullable,
        action: z.string(),
        entity_type: z.string(),
        entity_id: nullable,
        changes: z.record(z.string(), z.unknown()),
        ip: nullable,
        user_agent: nullable,
        request_id: nullable,
      }),
    ),
    next_cursor: nullable,
  })
  .transform((page) => ({
    data: page.data.map((l) => ({
      id: l.id,
      occurredAt: l.occurred_at,
      tenant: l.tenant_id ? { id: l.tenant_id, slug: l.tenant_slug, name: l.tenant_name } : null,
      actorType: l.actor_type,
      actorEmail: l.actor_email,
      action: l.action,
      entityType: l.entity_type,
      entityId: l.entity_id,
      changes: l.changes,
      ip: l.ip,
      userAgent: l.user_agent,
      requestId: l.request_id,
    })),
    nextCursor: page.next_cursor,
  }));
export type AuditPage = z.infer<typeof pageSchema>;
export type AuditEntry = AuditPage["data"][number];

/** Start of a day in India time (the dates admins type in). */
const startOfDay = (day: string) => `${day}T00:00:00+05:30`;
/** The end of an inclusive day: the start of the next one. */
function endOfDay(day: string): string {
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return startOfDay(next.toISOString().slice(0, 10));
}

export async function listAuditLogs(client: Client, query: ListAuditQuery): Promise<AuditPage> {
  const { data, error } = await client.rpc("admin_list_audit_logs", {
    p_business: query.business,
    p_actor_email: query.actor,
    p_action: query.action,
    p_from: query.from ? startOfDay(query.from) : undefined,
    p_to: query.to ? endOfDay(query.to) : undefined,
    p_scope: query.scope,
    p_include_views: query.views,
    p_limit: query.limit,
    p_cursor: query.cursor,
  });
  if (error) throw toAppErrorFromDatabase(error, ERRORS);
  const parsed = pageSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("admin_list_audit_logs returned an unexpected shape"),
    });
  }
  return parsed.data;
}
