/**
 * The account deletion job (Task 12.7). GET /api/internal/account-deletions/run
 * runs it every hour. Each run:
 *
 *   1. reminds owners 3 days before their business is deleted;
 *   2. deletes the businesses whose 30 days are up, in stages:
 *        begin   stops the plan at the payment provider, then closes the
 *                business (and its plan, domains and exports in progress)
 *        files   removes its stored files through the storage API
 *        erase   anonymises the financial records kept, then deletes the
 *                rest, children first, a batch at a time
 *        finish  deletes its audit trail, takes its name and contacts off,
 *                and records what went; the owners get a last email
 *      A run works a few minutes, then hands over to the next; a stage that
 *      fails is tried again 15 minutes later, for as long as it takes
 *      (Super Admin sees the error on the business's page);
 *   3. deletes the financial records kept once their 8 years are up.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { stopRenewal } from "@/modules/subscriptions/server";
import { sendEmail, type EmailMessage } from "@/services/email";
import { emailHtml, emailParagraph } from "@/services/email/html";
import { getPaymentProvider } from "@/services/payments";
import { removeObjects } from "@/services/storage";
import type { Database } from "@/types/database";

import { FINANCIAL_RECORDS_YEARS } from "../deletion";

/** A plan the payment provider still renews, for the job to stop. */
export interface RenewalToStop {
  subscriptionId: string;
  provider: string;
  providerSubscriptionId: string;
  tenantId: string;
}

export interface DeletionJobDeps {
  /** The service role. */
  client: SupabaseClient<Database>;
  /** Removes stored files. */
  remove(bucket: string, names: string[]): Promise<void>;
  /** Tells the payment provider not to renew; false when it couldn't. */
  stopRenewal(target: RenewalToStop): Promise<boolean>;
  sendEmail(message: EmailMessage): Promise<unknown>;
  /** Milliseconds, as Date.now(). */
  now(): number;
}

export const DELETION_LIMITS = {
  /** Files listed (and removed) at a time. */
  filePage: 100,
  /** Rows anonymised or deleted per database call. */
  eraseRows: 2000,
  /** Records purged per call. */
  purgeRows: 2000,
};
export type DeletionLimits = typeof DELETION_LIMITS;

/** The run works this long, then hands over (the route allows 300 s). */
export const RUN_BUDGET_MS = 200_000;
/** Longer than any run, so a live run keeps its deletion. */
const LOCK_SECONDS = 600;
const RETRY_SECONDS = 900;
/** While the payment provider hasn't stopped the plan (the database goes on after a day). */
const STOP_RETRY_SECONDS = 3600;

export interface AccountDeletionRun {
  /** Owners reminded (per business). */
  reminded: number;
  deleted: number;
  /** Handed over to the next run. */
  continuing: number;
  /** Waiting for the payment provider to stop the plan. */
  waiting: number;
  /** Failed this time; tried again. */
  retrying: number;
  /** Financial records purged after their 8 years. */
  purgedRows: number;
  purged: number;
}

// ── What the database returns ─────────────────────────────────────────────
const claimedSchema = z
  .object({ id: z.string(), tenant_id: z.string(), stage: z.string(), attempts: z.number() })
  .nullable();
type Claimed = NonNullable<z.infer<typeof claimedSchema>>;

const stageSchema = z.object({ stage: z.string() });
const beginSchema = z.object({
  stage: z.string(),
  stop: z
    .object({
      subscription_id: z.string(),
      provider: z.string(),
      provider_subscription_id: z.string(),
    })
    .optional(),
});
const objectsSchema = z.array(z.object({ bucket: z.string(), name: z.string() }));
const finishSchema = z.object({
  stage: z.string(),
  business_name: z.string().optional(),
  notify: z.array(z.string()).optional(),
});
const purgeSchema = z.object({ domains: z.number(), rows: z.number(), purged: z.number() });

function parse<T>(schema: z.ZodType<T>, data: unknown, fn: string): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success)
    throw new Error(`${fn} returned an unexpected shape: ${parsed.error.message}`);
  return parsed.data;
}

type Rpc = Database["public"]["Functions"];

async function call<F extends keyof Rpc & string, T>(
  deps: DeletionJobDeps,
  fn: F,
  args: Rpc[F]["Args"],
  schema: z.ZodType<T>,
): Promise<T> {
  const { data, error } = await (
    deps.client.rpc as unknown as (
      fn: string,
      args: unknown,
    ) => Promise<{ data: unknown; error: { message: string } | null }>
  )(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return parse(schema, data, fn);
}

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

// ── The last email ─────────────────────────────────────────────────────────
/** To the owners once their business is deleted (the notification queue went with it). */
export function goodbyeEmail(to: string, businessName: string): EmailMessage {
  const lines = [
    "Hi,",
    `As asked, we have deleted ${businessName} from MakerZone, with its customers, appointments, team, files and everything else. Its web address name is free again.`,
    `The invoices and payments the law asks us to keep stay for ${FINANCIAL_RECORDS_YEARS} years, without your customers' details, and are then deleted too.`,
    "Thank you for using MakerZone.",
    "The MakerZone team",
  ];
  return {
    to,
    subject: `${businessName} has been deleted from MakerZone`,
    text: lines.join("\n\n"),
    html: emailHtml({ name: "MakerZone" }, lines.map((l) => emailParagraph(l)).join("")),
    tag: "account_deletion_completed",
  };
}

// ── One deletion ───────────────────────────────────────────────────────────
type Outcome = "deleted" | "continuing" | "waiting";

async function deleteBusiness(
  deps: DeletionJobDeps,
  limits: DeletionLimits,
  claimed: Claimed,
  deadline: number,
): Promise<Outcome> {
  const id = claimed.id;
  let stage = claimed.stage;
  while (deps.now() < deadline) {
    switch (stage) {
      case "begin": {
        const begun = await call(deps, "begin_account_deletion", { p_id: id }, beginSchema);
        if (begun.stop) {
          const stopped = await deps.stopRenewal({
            subscriptionId: begun.stop.subscription_id,
            provider: begun.stop.provider,
            providerSubscriptionId: begun.stop.provider_subscription_id,
            tenantId: claimed.tenant_id,
          });
          if (stopped) continue; // begins again, now the plan won't renew
          await call(
            deps,
            "fail_account_deletion",
            {
              p_id: id,
              p_error: `Waiting for ${begun.stop.provider} to stop renewing the plan.`,
              p_retry_seconds: STOP_RETRY_SECONDS,
            },
            z.unknown(),
          );
          return "waiting";
        }
        stage = begun.stage;
        break;
      }
      case "files": {
        const done = await removeFiles(deps, limits, id, deadline);
        if (!done) return "continuing";
        stage = "erase";
        break;
      }
      case "erase": {
        const erased = await call(
          deps,
          "erase_account_data",
          { p_id: id, p_limit: limits.eraseRows },
          stageSchema,
        );
        stage = erased.stage;
        break;
      }
      case "finish": {
        const finished = await call(deps, "finish_account_deletion", { p_id: id }, finishSchema);
        if (finished.stage !== "done") {
          stage = finished.stage;
          break;
        }
        await sayGoodbye(
          deps,
          claimed,
          finished.business_name ?? "Your business",
          finished.notify ?? [],
        );
        logger.info("account deleted", { tenant_id: claimed.tenant_id, deletion_id: id });
        return "deleted";
      }
      default:
        throw new Error(`unknown stage ${stage}`);
    }
  }
  await call(deps, "release_account_deletion", { p_id: id }, z.unknown());
  return "continuing";
}

/** Removes the business's stored files a page at a time. False: out of time (counted so far). */
async function removeFiles(
  deps: DeletionJobDeps,
  limits: DeletionLimits,
  id: string,
  deadline: number,
): Promise<boolean> {
  const removed: Record<string, number> = {};
  let previous = "";
  for (;;) {
    if (deps.now() >= deadline) {
      await call(
        deps,
        "account_deletion_files_removed",
        { p_id: id, p_removed: removed, p_done: false },
        stageSchema,
      );
      await call(deps, "release_account_deletion", { p_id: id }, z.unknown());
      return false;
    }
    const objects = await call(
      deps,
      "account_deletion_objects",
      { p_id: id, p_limit: limits.filePage },
      objectsSchema,
    );
    if (objects.length === 0) break;
    const first = `${objects[0].bucket}/${objects[0].name}`;
    // Removed without an error, yet still listed: don't go round forever.
    if (first === previous) throw new Error(`stored file ${first} was not removed`);
    previous = first;

    const byBucket = new Map<string, string[]>();
    for (const o of objects) byBucket.set(o.bucket, [...(byBucket.get(o.bucket) ?? []), o.name]);
    for (const [bucket, names] of byBucket) {
      await deps.remove(bucket, names);
      removed[bucket] = (removed[bucket] ?? 0) + names.length;
    }
  }
  await call(
    deps,
    "account_deletion_files_removed",
    { p_id: id, p_removed: removed, p_done: true },
    stageSchema,
  );
  return true;
}

async function sayGoodbye(
  deps: DeletionJobDeps,
  claimed: Claimed,
  businessName: string,
  to: string[],
): Promise<void> {
  const results = await Promise.allSettled(
    to.map((email) => deps.sendEmail(goodbyeEmail(email, businessName))),
  );
  const failed = results.filter((r) => r.status === "rejected").length;
  if (failed > 0) {
    // The business is deleted all the same.
    logger.warn("account deletion email not sent", {
      tenant_id: claimed.tenant_id,
      deletion_id: claimed.id,
      failed,
    });
  }
}

// ── The run ────────────────────────────────────────────────────────────────
function defaultDeps(): DeletionJobDeps {
  return {
    client: getSupabaseAdminClient(),
    remove: removeObjects,
    stopRenewal: async (target) => {
      const provider = getPaymentProvider();
      if (!provider || provider.name !== target.provider) return false;
      return stopRenewal(provider, {
        subscriptionId: target.subscriptionId,
        providerSubscriptionId: target.providerSubscriptionId,
        tenantId: target.tenantId,
      });
    },
    sendEmail,
    now: () => Date.now(),
  };
}

export async function runAccountDeletions(
  options: { budgetMs?: number; deps?: DeletionJobDeps; limits?: Partial<DeletionLimits> } = {},
): Promise<AccountDeletionRun> {
  const deps = options.deps ?? defaultDeps();
  const limits = { ...DELETION_LIMITS, ...options.limits };
  const deadline = deps.now() + (options.budgetMs ?? RUN_BUDGET_MS);
  const run: AccountDeletionRun = {
    reminded: 0,
    deleted: 0,
    continuing: 0,
    waiting: 0,
    retrying: 0,
    purgedRows: 0,
    purged: 0,
  };

  run.reminded = await call(deps, "account_deletion_reminders", { p_limit: 50 }, z.number());

  while (deps.now() < deadline) {
    const claimed = await call(
      deps,
      "claim_account_deletion",
      { p_lock_seconds: LOCK_SECONDS },
      claimedSchema,
    );
    if (!claimed) break;
    try {
      run[await deleteBusiness(deps, limits, claimed, deadline)] += 1;
    } catch (err) {
      logger.error("account deletion step failed", {
        tenant_id: claimed.tenant_id,
        deletion_id: claimed.id,
        stage: claimed.stage,
        attempts: claimed.attempts,
        error: message(err),
      });
      await call(
        deps,
        "fail_account_deletion",
        { p_id: claimed.id, p_error: message(err), p_retry_seconds: RETRY_SECONDS },
        z.unknown(),
      );
      run.retrying += 1;
    }
  }

  while (deps.now() < deadline) {
    const purge = await call(
      deps,
      "purge_account_deletions",
      { p_limit: limits.purgeRows },
      purgeSchema,
    );
    run.purgedRows += purge.rows;
    run.purged += purge.purged;
    if (purge.rows === 0 && purge.purged === 0) break;
  }

  if (Object.values(run).some((n) => n > 0)) logger.info("account deletion run", { ...run });
  return run;
}
