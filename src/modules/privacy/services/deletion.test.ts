import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError, isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import {
  adminCancelAccountDeletion,
  cancelAccountDeletion,
  deletionError,
  getAccountDeletion,
  getAdminAccountDeletion,
  requestAccountDeletion,
} from "./deletion";

const log = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }));
const cancelSubscription = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logger", () => ({ logger: log }));
vi.mock("@/modules/subscriptions/server", () => ({ cancelSubscription }));

const client = (reply: { data?: unknown; error?: unknown }) => {
  const rpc = vi.fn().mockResolvedValue({ data: reply.data ?? null, error: reply.error ?? null });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const TENANT = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const ID = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";

const SCHEDULED = {
  id: ID,
  status: "scheduled",
  requested_at: "2027-01-18T09:00:00+00:00",
  requested_by: "Asha",
  scheduled_for: "2027-02-17T09:00:00+00:00",
  reason: "Closing the shop",
  cancelled_at: null,
  cancelled_by: null,
  started_at: null,
  completed_at: null,
};

beforeEach(() => {
  cancelSubscription.mockReset();
  log.warn.mockReset();
});

describe("account deletion services", () => {
  it("reads the latest deletion and what to type", async () => {
    const { rpc, client: c } = client({
      data: { confirm_with: "glow-salon", grace_days: 30, deletion: SCHEDULED },
    });
    await expect(getAccountDeletion(c, TENANT)).resolves.toEqual({
      confirmWith: "glow-salon",
      graceDays: 30,
      deletion: {
        id: ID,
        status: "scheduled",
        requestedAt: SCHEDULED.requested_at,
        requestedBy: "Asha",
        scheduledFor: SCHEDULED.scheduled_for,
        reason: "Closing the shop",
        cancelledAt: null,
        cancelledBy: null,
        startedAt: null,
        completedAt: null,
      },
    });
    expect(rpc).toHaveBeenCalledWith("account_deletion", { p_tenant_id: TENANT });
  });

  it("schedules the deletion, then stops the plan renewing", async () => {
    const { rpc, client: c } = client({ data: SCHEDULED });
    cancelSubscription.mockResolvedValue({ endsAt: "2027-02-01T00:00:00Z" });

    const deletion = await requestAccountDeletion(c, TENANT, {
      confirm: "glow-salon",
      reason: "Closing the shop",
    });

    expect(deletion.scheduledFor).toBe(SCHEDULED.scheduled_for);
    expect(rpc).toHaveBeenCalledWith("request_account_deletion", {
      p_tenant_id: TENANT,
      p_confirm: "glow-salon",
      p_reason: "Closing the shop",
    });
    expect(cancelSubscription).toHaveBeenCalledWith(c, TENANT);
  });

  it("goes on when there is no paid plan to stop, and logs other failures", async () => {
    const { client: c } = client({ data: SCHEDULED });
    cancelSubscription.mockRejectedValueOnce(new AppError("CONFLICT", { message: "No plan." }));
    await expect(
      requestAccountDeletion(c, TENANT, { confirm: "glow-salon", reason: undefined }),
    ).resolves.toBeTruthy();
    expect(log.warn).not.toHaveBeenCalled();

    cancelSubscription.mockRejectedValueOnce(new Error("provider down"));
    await expect(
      requestAccountDeletion(c, TENANT, { confirm: "glow-salon", reason: undefined }),
    ).resolves.toBeTruthy();
    expect(log.warn).toHaveBeenCalledWith(
      "plan not cancelled with the account deletion",
      expect.objectContaining({ tenant_id: TENANT, error: "provider down" }),
    );
  });

  it("doesn't touch the plan when the request fails", async () => {
    const { client: c } = client({
      error: { code: "MZ038", message: "Type glow-salon to confirm." },
    });
    let error: unknown;
    try {
      await requestAccountDeletion(c, TENANT, { confirm: "glow", reason: undefined });
    } catch (e) {
      error = e;
    }
    expect(isAppError(error) && error.code).toBe("VALIDATION_FAILED");
    expect(isAppError(error) && error.message).toBe("Type glow-salon to confirm.");
    expect(cancelSubscription).not.toHaveBeenCalled();
  });

  it("cancels", async () => {
    const { rpc, client: c } = client({
      data: {
        ...SCHEDULED,
        status: "cancelled",
        cancelled_at: SCHEDULED.requested_at,
        cancelled_by: "Chitra",
      },
    });
    await expect(cancelAccountDeletion(c, TENANT)).resolves.toMatchObject({
      status: "cancelled",
      cancelledBy: "Chitra",
    });
    expect(rpc).toHaveBeenCalledWith("cancel_account_deletion", { p_tenant_id: TENANT });
  });

  it("maps the database's errors", () => {
    const code = (sqlstate: string, message = "x") => deletionError({ code: sqlstate, message });
    expect(code("42501").code).toBe("FORBIDDEN");
    expect(code("42501").message).toBe("Only the business's owners can delete it.");
    expect(code("MZ039", "This business is already set to be deleted.").code).toBe("CONFLICT");
    expect(code("MZ040", "The deletion has started and can't be stopped.").code).toBe("CONFLICT");
    expect(code("P0002", "There is no deletion to cancel.").code).toBe("NOT_FOUND");
    expect(code("MZ011", "give a reason (3–500 characters)").message).toBe(
      "Give a reason (3–500 characters).",
    );
  });

  it("gives Super Admin the progress and the deletion audit", async () => {
    const { client: c } = client({
      data: {
        deletion: {
          ...SCHEDULED,
          status: "deleting",
          started_at: "2027-02-17T10:00:00+00:00",
          stage: "erase",
          attempts: 2,
          last_error: "erase_account_data: timeout",
          retain_until: null,
          summary: { files: { "tenant-files": 12 } },
        },
        history: [
          {
            id: "h1",
            request_id: ID,
            event: "files_removed",
            entity: "tenant-files",
            rows: 12,
            details: {},
            actor_type: "system",
            actor: null,
            performed_at: "2027-02-17T10:01:00+00:00",
          },
        ],
      },
    });
    const admin = await getAdminAccountDeletion(c, TENANT);
    expect(admin.deletion).toMatchObject({
      status: "deleting",
      stage: "erase",
      attempts: 2,
      lastError: "erase_account_data: timeout",
      summary: { deleted: {}, kept: {}, files: { "tenant-files": 12 } },
    });
    expect(admin.history).toEqual([
      {
        id: "h1",
        requestId: ID,
        event: "files_removed",
        entity: "tenant-files",
        rows: 12,
        details: {},
        actorType: "system",
        actor: null,
        performedAt: "2027-02-17T10:01:00+00:00",
      },
    ]);
  });

  it("lets Super Admin cancel with a reason", async () => {
    const { rpc, client: c } = client({ data: { ...SCHEDULED, status: "cancelled" } });
    await adminCancelAccountDeletion(c, TENANT, "The owner called");
    expect(rpc).toHaveBeenCalledWith("admin_cancel_account_deletion", {
      p_tenant_id: TENANT,
      p_reason: "The owner called",
    });
  });
});
