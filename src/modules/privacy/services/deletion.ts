/**
 * Account deletion for the business's owners and Super Admin (Task 12.7),
 * through the database functions: they check who may, keep the deletion
 * audit and tell the owners. The deleting itself is the job's
 * (deletion-job.ts).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { toAppErrorFromDatabase, type DatabaseError } from "@/lib/supabase/errors";
import { cancelSubscription } from "@/modules/subscriptions/server";
import type { Database } from "@/types/database";

import {
  ACCOUNT_DELETION_STATUSES,
  DELETION_EVENTS,
  type AccountDeletion,
  type AccountDeletionState,
  type AdminAccountDeletion,
  type RequestAccountDeletion,
} from "../deletion";

type Client = SupabaseClient<Database>;

const sentence = (message: string) => (/[.!?]$/.test(message) ? message : `${message}.`);
const capitalised = (message: string) => message.charAt(0).toUpperCase() + message.slice(1);

/** Database errors of the deletion functions → AppError. */
export function deletionError(error: DatabaseError): AppError {
  return toAppErrorFromDatabase(error, {
    codes: {
      "42501": (e) =>
        new AppError("FORBIDDEN", {
          message: "Only the business's owners can delete it.",
          cause: e,
        }),
      P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message), cause: e }),
      // The web address name wasn't typed, or the reason is too long.
      MZ038: (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message), cause: e }),
      // Already scheduled.
      MZ039: (e) => new AppError("CONFLICT", { message: sentence(e.message), cause: e }),
      // Too late to cancel.
      MZ040: (e) => new AppError("CONFLICT", { message: sentence(e.message), cause: e }),
      // Super Admin's reason.
      MZ011: (e) =>
        new AppError("VALIDATION_FAILED", { message: sentence(capitalised(e.message)), cause: e }),
    },
  });
}

function parse<T>(schema: z.ZodType<T>, data: unknown, fn: string): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      message: `${fn} returned an unexpected shape`,
      cause: parsed.error,
    });
  }
  return parsed.data;
}

const deletionFields = {
  id: z.string(),
  status: z.enum(ACCOUNT_DELETION_STATUSES),
  requested_at: z.string(),
  requested_by: z.string().nullable(),
  scheduled_for: z.string(),
  reason: z.string().nullable(),
  cancelled_at: z.string().nullable(),
  cancelled_by: z.string().nullable(),
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
};

type DeletionRow = z.infer<z.ZodObject<typeof deletionFields>>;

const toDeletion = (d: DeletionRow): AccountDeletion => ({
  id: d.id,
  status: d.status,
  requestedAt: d.requested_at,
  requestedBy: d.requested_by,
  scheduledFor: d.scheduled_for,
  reason: d.reason,
  cancelledAt: d.cancelled_at,
  cancelledBy: d.cancelled_by,
  startedAt: d.started_at,
  completedAt: d.completed_at,
});

const deletionSchema = z.object(deletionFields).transform(toDeletion);

const stateSchema = z
  .object({
    confirm_with: z.string(),
    grace_days: z.number(),
    deletion: deletionSchema.nullable(),
  })
  .transform((s): AccountDeletionState => ({
    confirmWith: s.confirm_with,
    graceDays: s.grace_days,
    deletion: s.deletion,
  }));

const counts = z.record(z.string(), z.number()).catch({});

const adminSchema = z
  .object({
    deletion: z
      .object({
        ...deletionFields,
        stage: z.string().nullable(),
        attempts: z.number(),
        last_error: z.string().nullable(),
        retain_until: z.string().nullable(),
        summary: z
          .object({ deleted: counts.optional(), kept: counts.optional(), files: counts.optional() })
          .catch({}),
      })
      .nullable(),
    history: z.array(
      z.object({
        id: z.string(),
        request_id: z.string(),
        event: z.enum(DELETION_EVENTS),
        entity: z.string().nullable(),
        rows: z.number().nullable(),
        details: z.record(z.string(), z.unknown()).catch({}),
        actor_type: z.enum(["user", "platform_admin", "system"]),
        actor: z.string().nullable(),
        performed_at: z.string(),
      }),
    ),
  })
  .transform((a): AdminAccountDeletion => ({
    deletion: a.deletion && {
      ...toDeletion(a.deletion),
      stage: a.deletion.stage,
      attempts: a.deletion.attempts,
      lastError: a.deletion.last_error,
      retainUntil: a.deletion.retain_until,
      summary: {
        deleted: a.deletion.summary.deleted ?? {},
        kept: a.deletion.summary.kept ?? {},
        files: a.deletion.summary.files ?? {},
      },
    },
    history: a.history.map((h) => ({
      id: h.id,
      requestId: h.request_id,
      event: h.event,
      entity: h.entity,
      rows: h.rows,
      details: h.details,
      actorType: h.actor_type,
      actor: h.actor,
      performedAt: h.performed_at,
    })),
  }));

/** The latest deletion, and what to type to ask for one (owners only). */
export async function getAccountDeletion(
  client: Client,
  tenantId: string,
): Promise<AccountDeletionState> {
  const { data, error } = await client.rpc("account_deletion", { p_tenant_id: tenantId });
  if (error) throw deletionError(error);
  return parse(stateSchema, data, "account_deletion");
}

/**
 * Schedules the deletion (owners only), then stops the plan from renewing:
 * nobody should pay for a business about to be deleted. That part is best
 * effort; the subscription lifecycle job stops the provider's renewals too.
 */
export async function requestAccountDeletion(
  client: Client,
  tenantId: string,
  input: RequestAccountDeletion,
): Promise<AccountDeletion> {
  const { data, error } = await client.rpc("request_account_deletion", {
    p_tenant_id: tenantId,
    p_confirm: input.confirm,
    p_reason: input.reason,
  });
  if (error) throw deletionError(error);
  const deletion = parse(deletionSchema, data, "request_account_deletion");
  logger.info("account deletion scheduled", {
    tenant_id: tenantId,
    deletion_id: deletion.id,
    scheduled_for: deletion.scheduledFor,
  });

  try {
    await cancelSubscription(client, tenantId);
  } catch (cause) {
    // No paid plan (a trial, or already cancelled) is the usual reason.
    if (!(cause instanceof AppError && cause.code === "CONFLICT")) {
      logger.warn("plan not cancelled with the account deletion", {
        tenant_id: tenantId,
        error: cause instanceof Error ? cause.message : String(cause),
      });
    }
  }
  return deletion;
}

/** Cancels a scheduled deletion (any owner, until it starts). */
export async function cancelAccountDeletion(
  client: Client,
  tenantId: string,
): Promise<AccountDeletion> {
  const { data, error } = await client.rpc("cancel_account_deletion", { p_tenant_id: tenantId });
  if (error) throw deletionError(error);
  return parse(deletionSchema, data, "cancel_account_deletion");
}

/** A business's latest deletion with the job's progress, and its deletion audit (platform admins). */
export async function getAdminAccountDeletion(
  client: Client,
  tenantId: string,
): Promise<AdminAccountDeletion> {
  const { data, error } = await client.rpc("admin_account_deletion", { p_tenant_id: tenantId });
  if (error) throw deletionError(error);
  return parse(adminSchema, data, "admin_account_deletion");
}

/** Cancels a scheduled deletion for the owners (Super Admins, with a reason). */
export async function adminCancelAccountDeletion(
  client: Client,
  tenantId: string,
  reason: string,
): Promise<AccountDeletion> {
  const { data, error } = await client.rpc("admin_cancel_account_deletion", {
    p_tenant_id: tenantId,
    p_reason: reason,
  });
  if (error) throw deletionError(error);
  return parse(deletionSchema, data, "admin_cancel_account_deletion");
}
