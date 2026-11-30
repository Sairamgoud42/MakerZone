/**
 * AuditService (§8.C): application-level audit records, next to the ones the
 * database functions write themselves (defence in depth).
 *
 *   await auditService.record(ctx, {
 *     action: "customer.exported", entityType: "customer", changes: { rows: 120 },
 *   });
 *
 * Written through write_audit_log() with the caller's session: the actor is
 * always the signed-in user, the business must be theirs, and sensitive keys
 * (passwords, tokens, …) are redacted by the database. Append-only.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import type { RequestMeta } from "@/lib/http/request-meta";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

/** What the service needs from a request context (getRequestContext() provides it). */
export interface AuditContext {
  client: SupabaseClient<Database>;
  tenant: { id: string };
  meta: RequestMeta;
}

export interface AuditEntry {
  /** `entity.verb`, e.g. "customer.exported", "role.permissions_changed". */
  action: string;
  /** Lowercase word, e.g. "customer". */
  entityType: string;
  entityId?: string;
  /** Before/after values or other details. Sensitive keys are removed. */
  changes?: Record<string, unknown>;
}

const ACTION = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const ENTITY_TYPE = /^[a-z][a-z0-9_]*$/;

export const auditService = {
  /** Writes one audit row and returns its id. Fails if the row cannot be written. */
  async record(ctx: AuditContext, entry: AuditEntry): Promise<string> {
    if (!ACTION.test(entry.action) || !ENTITY_TYPE.test(entry.entityType)) {
      throw new AppError("INTERNAL", {
        cause: new Error(`invalid audit entry: ${entry.action} / ${entry.entityType}`),
      });
    }
    const { data, error } = await ctx.client.rpc("write_audit_log", {
      p_tenant_id: ctx.tenant.id,
      p_action: entry.action,
      p_entity_type: entry.entityType,
      p_entity_id: entry.entityId,
      p_changes: (entry.changes ?? {}) as Json,
      p_ip: ctx.meta.ip,
      p_user_agent: ctx.meta.userAgent,
      p_request_id: ctx.meta.requestId,
    });
    if (error) throw toAppErrorFromDatabase(error);
    return data;
  },
};
