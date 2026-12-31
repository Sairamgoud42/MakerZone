/**
 * Account deletion (§8.N, Task 12.7): an owner asks to delete the business,
 * typing its web address name to confirm. It waits 30 days, when any owner
 * can cancel it; then a background job deletes the business's data. Only the
 * statutory financial records stay, without people's details, for 8 years.
 * Client-safe: labels, limits, shapes and the request's validation.
 */
import { z } from "zod";

export const ACCOUNT_DELETION_STATUSES = [
  "scheduled",
  "cancelled",
  "deleting",
  "deleted",
  "purged",
] as const;
export type AccountDeletionStatus = (typeof ACCOUNT_DELETION_STATUSES)[number];

export const ACCOUNT_DELETION_STATUS_LABEL: Record<AccountDeletionStatus, string> = {
  scheduled: "Scheduled",
  cancelled: "Cancelled",
  deleting: "Being deleted",
  deleted: "Deleted",
  purged: "Deleted, records purged",
};

/** Days between the request and the deletion, when owners can cancel it. */
export const ACCOUNT_DELETION_GRACE_DAYS = 30;
/** Years the financial records are kept after the deletion. */
export const FINANCIAL_RECORDS_YEARS = 8;

export interface AccountDeletion {
  id: string;
  status: AccountDeletionStatus;
  requestedAt: string;
  /** Who asked (their name), when they still have an account. */
  requestedBy: string | null;
  scheduledFor: string;
  reason: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

/** What an owner sees: the latest deletion, and what to type to ask for one. */
export interface AccountDeletionState {
  /** The business's web address name. */
  confirmWith: string;
  graceDays: number;
  deletion: AccountDeletion | null;
}

/** The workflow is under way: nothing new can be asked for. */
export const isDeletionOpen = (d: Pick<AccountDeletion, "status"> | null) =>
  d?.status === "scheduled" || d?.status === "deleting";

/** POST /api/v1/account-deletion */
export const requestAccountDeletionSchema = z.object({
  confirm: z
    .string({ error: "Type the business's web address name to confirm." })
    .trim()
    .min(1, { error: "Type the business's web address name to confirm." })
    .max(100),
  reason: z
    .string()
    .trim()
    .max(500, { error: "Keep the reason to 500 characters." })
    .optional()
    .transform((v) => v || undefined),
});
export type RequestAccountDeletion = z.infer<typeof requestAccountDeletionSchema>;

// ── Super Admin ─────────────────────────────────────────────────────────────
export const DELETION_EVENTS = [
  "requested",
  "cancelled",
  "reminded",
  "started",
  "subscription_not_stopped",
  "files_removed",
  "rows_deleted",
  "rows_kept",
  "completed",
  "rows_purged",
  "purged",
] as const;
export type DeletionEvent = (typeof DELETION_EVENTS)[number];

export const DELETION_EVENT_LABEL: Record<DeletionEvent, string> = {
  requested: "Asked for",
  cancelled: "Cancelled",
  reminded: "Owners reminded",
  started: "Deletion started",
  subscription_not_stopped: "Plan not stopped at the payment provider",
  files_removed: "Files removed",
  rows_deleted: "Rows deleted",
  rows_kept: "Records kept",
  completed: "Deleted",
  rows_purged: "Records purged",
  purged: "Records purged, all done",
};

/** A step of the deletion audit. */
export interface DeletionAuditEntry {
  id: string;
  requestId: string;
  event: DeletionEvent;
  /** The table or bucket it was about. */
  entity: string | null;
  rows: number | null;
  details: Record<string, unknown>;
  actorType: "user" | "platform_admin" | "system";
  /** Their name, when they still have an account. */
  actor: string | null;
  performedAt: string;
}

export interface AdminAccountDeletion {
  deletion:
    | (AccountDeletion & {
        /** The job's stage while it deletes. */
        stage: string | null;
        attempts: number;
        lastError: string | null;
        retainUntil: string | null;
        summary: {
          deleted: Record<string, number>;
          kept: Record<string, number>;
          files: Record<string, number>;
        };
      })
    | null;
  /** Latest first, up to 200 steps, across all the business's deletions. */
  history: DeletionAuditEntry[];
}

/** POST /api/v1/admin/tenants/{id}/deletion/cancel */
export const adminCancelDeletionSchema = z.object({
  reason: z
    .string({ error: "Give a reason (at least 3 characters)." })
    .trim()
    .min(3, { error: "Give a reason (at least 3 characters)." })
    .max(500),
});
