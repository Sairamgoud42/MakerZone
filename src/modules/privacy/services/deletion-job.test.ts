import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { goodbyeEmail, runAccountDeletions, type DeletionJobDeps } from "./deletion-job";

const log = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: log }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: vi.fn() }));
vi.mock("@/modules/subscriptions/server", () => ({ stopRenewal: vi.fn() }));
vi.mock("@/services/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/services/payments", () => ({ getPaymentProvider: vi.fn(() => null) }));
vi.mock("@/services/storage", () => ({ removeObjects: vi.fn() }));

const TENANT = "t-1";
const ID = "d-1";

interface StoredObject {
  bucket: string;
  name: string;
}

/** The job's database functions, as a little state machine (their rules are tested in pgTAP 099). */
function fakeDatabase({
  stage = "begin",
  renews = false,
  files = [] as StoredObject[],
  eraseCalls = 2,
  purges = [] as { domains: number; rows: number; purged: number }[],
  failing = null as string | null,
} = {}) {
  const state = {
    stage,
    renews,
    files: [...files],
    eraseCalls,
    purges: [...purges],
    claimed: false,
    removed: [] as Record<string, unknown>[],
    failed: [] as Record<string, unknown>[],
    released: 0,
  };
  const ok = (data: unknown) => ({ data, error: null });
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    if (fn === failing) return { data: null, error: { message: "boom" } };
    switch (fn) {
      case "account_deletion_reminders":
        return ok(1);
      case "claim_account_deletion":
        if (state.claimed) return ok(null);
        state.claimed = true;
        return ok({ id: ID, tenant_id: TENANT, stage: state.stage, attempts: 1 });
      case "begin_account_deletion":
        if (state.renews) {
          return ok({
            stage: "begin",
            stop: {
              subscription_id: "s-1",
              provider: "razorpay",
              provider_subscription_id: "sub_1",
            },
          });
        }
        state.stage = "files";
        return ok({ stage: "files" });
      case "account_deletion_objects":
        return ok(state.files.slice(0, args.p_limit as number));
      case "account_deletion_files_removed":
        state.removed.push(args);
        if (args.p_done) state.stage = "erase";
        return ok({ stage: state.stage });
      case "erase_account_data":
        state.eraseCalls -= 1;
        if (state.eraseCalls <= 0) state.stage = "finish";
        return ok({ stage: state.stage, deleted: 10 });
      case "finish_account_deletion":
        return ok({
          stage: "done",
          business_name: "Glow Salon",
          notify: ["a@example.com", "c@example.com"],
        });
      case "fail_account_deletion":
        state.failed.push(args);
        return ok(null);
      case "release_account_deletion":
        state.released += 1;
        return ok(null);
      case "purge_account_deletions":
        return ok(state.purges.shift() ?? { domains: 0, rows: 0, purged: 0 });
      default:
        throw new Error(`unexpected ${fn}`);
    }
  });
  return { state, rpc, client: { rpc } as unknown as SupabaseClient<Database> };
}

function depsFor(db: ReturnType<typeof fakeDatabase>, overrides: Partial<DeletionJobDeps> = {}) {
  let clock = 0;
  const deps: DeletionJobDeps = {
    client: db.client,
    remove: vi.fn(async (bucket: string, names: string[]) => {
      db.state.files = db.state.files.filter(
        (f) => !(f.bucket === bucket && names.includes(f.name)),
      );
    }),
    stopRenewal: vi.fn(async () => {
      db.state.renews = false;
      return true;
    }),
    sendEmail: vi.fn(async () => ({ id: null })),
    now: () => (clock += 1),
    ...overrides,
  };
  return deps;
}

beforeEach(() => {
  log.warn.mockReset();
  log.info.mockReset();
  log.error.mockReset();
});

describe("the account deletion job", () => {
  it("deletes a business stage by stage, after stopping its plan", async () => {
    const db = fakeDatabase({
      renews: true,
      files: [
        { bucket: "data-exports", name: "t-1/x/part-1.zip" },
        { bucket: "tenant-files", name: "t-1/a.png" },
        { bucket: "tenant-files", name: "t-1/b.png" },
      ],
      eraseCalls: 3,
      purges: [
        { domains: 1, rows: 5, purged: 0 },
        { domains: 0, rows: 0, purged: 1 },
      ],
    });
    const deps = depsFor(db);

    const run = await runAccountDeletions({ deps, limits: { filePage: 2 } });

    expect(run).toEqual({
      reminded: 1,
      deleted: 1,
      continuing: 0,
      waiting: 0,
      retrying: 0,
      purgedRows: 5,
      purged: 1,
    });
    expect(deps.stopRenewal).toHaveBeenCalledWith({
      subscriptionId: "s-1",
      provider: "razorpay",
      providerSubscriptionId: "sub_1",
      tenantId: TENANT,
    });
    // Two pages of files, each bucket at once.
    expect(vi.mocked(deps.remove).mock.calls).toEqual([
      ["data-exports", ["t-1/x/part-1.zip"]],
      ["tenant-files", ["t-1/a.png"]],
      ["tenant-files", ["t-1/b.png"]],
    ]);
    expect(db.state.removed).toEqual([
      { p_id: ID, p_removed: { "data-exports": 1, "tenant-files": 2 }, p_done: true },
    ]);
    expect(db.rpc.mock.calls.filter(([fn]) => fn === "erase_account_data")).toHaveLength(3);
    expect(vi.mocked(deps.sendEmail).mock.calls.map(([m]) => [m.to, m.subject])).toEqual([
      ["a@example.com", "Glow Salon has been deleted from MakerZone"],
      ["c@example.com", "Glow Salon has been deleted from MakerZone"],
    ]);
    expect(db.state.failed).toEqual([]);
  });

  it("waits while the payment provider hasn't stopped the plan", async () => {
    const db = fakeDatabase({ renews: true });
    const deps = depsFor(db, { stopRenewal: vi.fn(async () => false) });

    const run = await runAccountDeletions({ deps });

    expect(run.waiting).toBe(1);
    expect(db.state.failed).toEqual([
      {
        p_id: ID,
        p_error: "Waiting for razorpay to stop renewing the plan.",
        p_retry_seconds: 3600,
      },
    ]);
    expect(db.rpc.mock.calls.some(([fn]) => fn === "account_deletion_objects")).toBe(false);
  });

  it("tries a failing step again later, and says so", async () => {
    const db = fakeDatabase({ stage: "erase", failing: "erase_account_data" });
    const run = await runAccountDeletions({ deps: depsFor(db) });

    expect(run.retrying).toBe(1);
    expect(db.state.failed).toEqual([
      { p_id: ID, p_error: "erase_account_data: boom", p_retry_seconds: 900 },
    ]);
    expect(log.error).toHaveBeenCalledWith(
      "account deletion step failed",
      expect.objectContaining({ tenant_id: TENANT, deletion_id: ID, stage: "erase" }),
    );
  });

  it("stops when a file won't go, instead of trying forever", async () => {
    const db = fakeDatabase({
      stage: "files",
      files: [{ bucket: "tenant-files", name: "t-1/a.png" }],
    });
    const run = await runAccountDeletions({ deps: depsFor(db, { remove: vi.fn(async () => {}) }) });

    expect(run.retrying).toBe(1);
    expect(db.state.failed[0]?.p_error).toBe("stored file tenant-files/t-1/a.png was not removed");
  });

  it("hands a big deletion over to the next run", async () => {
    const db = fakeDatabase({ stage: "erase", eraseCalls: 1_000 });
    const run = await runAccountDeletions({ deps: depsFor(db), budgetMs: 50 });

    expect(run.continuing).toBe(1);
    expect(db.state.released).toBe(1);
    expect(db.state.stage).toBe("erase");
  });

  it("counts the files removed so far when time runs out", async () => {
    const files = Array.from({ length: 50 }, (_, i) => ({
      bucket: "tenant-files",
      name: `t-1/${i}`,
    }));
    const db = fakeDatabase({ stage: "files", files });
    const run = await runAccountDeletions({
      deps: depsFor(db),
      budgetMs: 20,
      limits: { filePage: 1 },
    });

    expect(run.continuing).toBe(1);
    const [counted] = db.state.removed;
    expect(counted).toMatchObject({ p_id: ID, p_done: false });
    expect((counted?.p_removed as Record<string, number>)["tenant-files"]).toBeGreaterThan(0);
    expect(db.state.released).toBe(1);
  });

  it("is quiet when there is nothing to do", async () => {
    const db = fakeDatabase();
    db.state.claimed = true;
    db.rpc.mockImplementationOnce(async () => ({ data: 0, error: null }));
    const run = await runAccountDeletions({ deps: depsFor(db) });

    expect(Object.values(run).every((n) => n === 0)).toBe(true);
    expect(log.info).not.toHaveBeenCalled();
  });
});

describe("the last email", () => {
  it("says what went and what is kept", () => {
    const email = goodbyeEmail("a@example.com", "Glow <Salon>");
    expect(email.subject).toBe("Glow <Salon> has been deleted from MakerZone");
    expect(email.text).toContain("we have deleted Glow <Salon> from MakerZone");
    expect(email.text).toContain("stay for 8 years, without your customers' details");
    expect(email.html).toContain("Glow &lt;Salon&gt;");
    expect(email.html).not.toContain("<Salon>");
  });
});
