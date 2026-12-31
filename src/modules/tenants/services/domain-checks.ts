/**
 * The domain job (§18.2, Task 12.4): GET /api/internal/domains/check runs it
 * every 10 minutes; "Check now" runs it for one domain.
 *
 * Each due domain goes as far as it can in one run:
 *   pending_verification  TXT _makerzone-verify.<domain> has the token?  → verified
 *   verified              attach it to the hosting project              → ssl_pending
 *   ssl_pending           provider verified + DNS points here + HTTPS   → active
 *   active / inactive     the same again (re-verification)              → active, or failing
 *   removing              detach it from the hosting project           → removed
 * The database (record_domain_check) decides the next state and when to look
 * again, and tells the owners. A domain whose check throws is retried after
 * its 10-minute claim runs out.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  DomainProviderError,
  getDomainChecks,
  getDomainProvider,
  type DomainChecks,
  type DomainProvider,
  type DomainRecords,
} from "@/services/domains";
import type { Database, Json } from "@/types/database";

import { DOMAIN_STATUSES, type DomainStatus } from "../domains";
import { domainError } from "./domains";
import { invalidateHostCache } from "./hostname-resolver";

export interface DomainCheckDeps {
  client: SupabaseClient<Database>;
  provider: DomainProvider | null;
  checks: DomainChecks;
}

export interface DomainCheckRun {
  checked: number;
  activated: number;
  failed: number;
  removed: number;
  errors: number;
}

const claimedSchema = z.array(
  z.object({
    id: z.string(),
    tenant_id: z.string(),
    hostname: z.string(),
    status: z.enum(DOMAIN_STATUSES),
    verification_token: z.string(),
    failed_checks: z.number(),
  }),
);
type Claimed = z.infer<typeof claimedSchema>[number];

const recordedSchema = z.object({
  status: z.enum([...DOMAIN_STATUSES, "removed"]),
  changed: z.boolean(),
});

type Outcome =
  | { outcome: "verified" | "attached" | "active" | "removed" }
  | { outcome: "failed"; error: string };
type Result = Outcome & {
  dns_records?: DomainRecords | null;
  provider_verification?: { type: string; domain: string; value: string }[] | null;
};

const NOT_CONNECTED =
  "Waiting for MakerZone to connect the domain to its hosting. You don't need to do anything.";

/** The record that points the domain here, in words. */
function pointAt(hostname: string, records: DomainRecords | null): string {
  if (!records) return "Point the domain at MakerZone with the record shown.";
  if (records.apex === hostname && records.a.length > 0) {
    return `Point the domain at MakerZone: add an A record for ${hostname} with the value ${records.a[0]}.`;
  }
  if (records.cname) {
    return `Point the domain at MakerZone: add a CNAME record for ${hostname} with the value ${records.cname}.`;
  }
  return "Point the domain at MakerZone with the record shown.";
}

const failed = (error: string, extra: Omit<Result, "outcome" | "error"> = {}): Result => ({
  outcome: "failed",
  error,
  ...extra,
});

/** One step for a domain in this state. */
async function step(domain: Claimed, status: DomainStatus, deps: DomainCheckDeps): Promise<Result> {
  const { provider, checks } = deps;
  const { hostname } = domain;
  const txtName = `_makerzone-verify.${hostname}`;

  try {
    switch (status) {
      case "pending_verification": {
        const records = provider ? await provider.records(hostname).catch(() => null) : null;
        const extra = records ? { dns_records: records } : {};
        const found = await checks.txtHas(txtName, domain.verification_token);
        if (found === null) {
          return failed("We couldn't look up the domain's DNS just now. We'll try again.", extra);
        }
        if (!found) {
          return failed(
            `We can't find the TXT record ${txtName} with the value shown yet. DNS changes can take up to an hour to show.`,
            extra,
          );
        }
        return { outcome: "verified", ...extra };
      }

      case "verified": {
        if (!provider) return failed(NOT_CONNECTED);
        const { challenges } = await provider.attach(hostname);
        return { outcome: "attached", provider_verification: challenges };
      }

      case "ssl_pending":
      case "active":
      case "inactive": {
        if (status !== "ssl_pending") {
          // Re-verification: the TXT record must still be there (a failed lookup isn't held against it).
          if ((await checks.txtHas(txtName, domain.verification_token)) === false) {
            return failed(
              `The TXT record ${txtName} was removed. Add it back with the value shown.`,
            );
          }
        }
        if (!provider) return failed(NOT_CONNECTED);
        let state = await provider.state(hostname);
        if (!state.attached) {
          await provider.attach(hostname);
          state = await provider.state(hostname);
        }
        const extra = {
          dns_records: state.records,
          provider_verification: state.challenges,
        };
        if (!state.verified) {
          return failed("Add the extra record our hosting provider asks for (shown below).", extra);
        }
        if (!state.configured) return failed(pointAt(hostname, state.records), extra);
        if (!(await checks.https(hostname))) {
          return failed(
            status === "ssl_pending"
              ? "The secure certificate isn't ready yet. This usually takes a few minutes."
              : `Your site doesn't open securely at https://${hostname}.`,
            extra,
          );
        }
        return { outcome: "active", ...extra };
      }

      case "removing": {
        if (provider) await provider.detach(hostname);
        return { outcome: "removed" };
      }
    }
  } catch (error) {
    if (error instanceof DomainProviderError) return failed(error.message);
    throw error;
  }
}

async function record(deps: DomainCheckDeps, id: string, result: Result) {
  const { data, error } = await deps.client.rpc("record_domain_check", {
    p_id: id,
    p_result: result as unknown as Json,
  });
  if (error) throw domainError(error);
  return recordedSchema.parse(data);
}

/** Takes one claimed domain as far as it goes. Returns its final status. */
async function checkClaimed(domain: Claimed, deps: DomainCheckDeps) {
  let status: DomainStatus | "removed" = domain.status;
  let outcome: Result["outcome"] = "failed";
  // At most the four moves pending → verified → ssl_pending → active.
  for (let i = 0; i < 4 && status !== "removed"; i++) {
    const result = await step(domain, status, deps);
    const recorded = await record(deps, domain.id, result);
    outcome = result.outcome;
    const moved = recorded.status !== status;
    status = recorded.status;
    // Done when nothing moved, a check failed, or it is as far as it goes.
    if (!moved || result.outcome === "failed" || status === "active") break;
  }
  return { status, outcome };
}

function defaults(): DomainCheckDeps {
  return {
    client: getSupabaseAdminClient(),
    provider: getDomainProvider(),
    checks: getDomainChecks(),
  };
}

async function claim(deps: DomainCheckDeps, args: { p_limit?: number; p_id?: string }) {
  const { data, error } = await deps.client.rpc("claim_domain_checks", args);
  if (error) throw domainError(error);
  return claimedSchema.parse(data);
}

/** The scheduled run: the domains that are due, up to `limit`. */
export async function runDomainChecks(
  deps: DomainCheckDeps = defaults(),
  limit = 20,
): Promise<DomainCheckRun> {
  const run: DomainCheckRun = { checked: 0, activated: 0, failed: 0, removed: 0, errors: 0 };
  const due = await claim(deps, { p_limit: limit });
  for (const domain of due) {
    try {
      const { status, outcome } = await checkClaimed(domain, deps);
      run.checked++;
      if (status === "active" && domain.status !== "active") run.activated++;
      if (status === "removed") run.removed++;
      if (outcome === "failed") run.failed++;
    } catch (err) {
      run.errors++;
      logger.warn("domain not checked", { domain_id: domain.id, hostname: domain.hostname, err });
    }
  }
  if (run.checked > 0) {
    // What this server instance serves; the others forget within a minute.
    invalidateHostCache();
    logger.info("domain check run", { ...run });
  }
  return run;
}

/** "Check now" (after request_custom_domain_check allowed it). */
export async function checkDomainNow(
  id: string,
  deps: DomainCheckDeps = defaults(),
): Promise<void> {
  const [domain] = await claim(deps, { p_id: id });
  if (!domain) return;
  await checkClaimed(domain, deps);
  invalidateHostCache();
}

/** After the response: a removal taken off the hosting provider, or a first look at a new domain. */
export function checkDomainSoon(id: string): void {
  after(() =>
    checkDomainNow(id).catch((err: unknown) =>
      logger.warn("domain not checked", { domain_id: id, err }),
    ),
  );
}
