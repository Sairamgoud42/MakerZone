import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DomainProviderError, type DomainChecks, type DomainProvider } from "@/services/domains";
import type { Database } from "@/types/database";

import type { DomainStatus } from "../domains";
import { checkDomainNow, runDomainChecks, type DomainCheckDeps } from "./domain-checks";

const invalidateHostCache = vi.hoisted(() => vi.fn());
const warn = vi.hoisted(() => vi.fn());
vi.mock("./hostname-resolver", () => ({ invalidateHostCache }));
vi.mock("@/lib/logger", () => ({ logger: { warn, info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));

type Status = DomainStatus | "removed";
interface Row {
  id: string;
  hostname: string;
  status: Status;
  token: string;
}

/** The two service-role functions, with record_domain_check's moves (the database's rules are tested in pgTAP). */
function fakeDatabase(rows: Row[]) {
  const recorded: { id: string; result: Record<string, unknown> }[] = [];
  const claimed: unknown[] = [];
  const NEXT: Record<string, Partial<Record<Status, Status>>> = {
    verified: { pending_verification: "verified" },
    attached: { verified: "ssl_pending" },
    active: { ssl_pending: "active", active: "active", inactive: "active" },
    removed: { removing: "removed" },
  };
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    if (fn === "claim_domain_checks") {
      claimed.push(args);
      const due = rows.filter((r) => r.status !== "removed" && (!args.p_id || r.id === args.p_id));
      return {
        data: due.map((r) => ({
          id: r.id,
          tenant_id: "t-1",
          hostname: r.hostname,
          status: r.status,
          verification_token: r.token,
          failed_checks: 0,
        })),
        error: null,
      };
    }
    if (fn === "record_domain_check") {
      const row = rows.find((r) => r.id === args.p_id)!;
      const result = args.p_result as Record<string, unknown>;
      recorded.push({ id: row.id, result });
      const next = NEXT[String(result.outcome)]?.[row.status];
      const changed = next !== undefined && next !== row.status;
      if (next) row.status = next;
      return { data: { status: row.status, changed }, error: null };
    }
    throw new Error(`unexpected rpc ${fn}`);
  });
  return { client: { rpc } as unknown as SupabaseClient<Database>, recorded, claimed, rpc };
}

const RECORDS = { a: ["198.51.100.1"], cname: "abc.dns.example", apex: "glow.in" };

function fakeProvider(overrides: Partial<DomainProvider> = {}): DomainProvider {
  return {
    name: "fake",
    records: vi.fn(async () => RECORDS),
    attach: vi.fn(async () => ({ challenges: [] })),
    state: vi.fn(async () => ({
      attached: true,
      verified: true,
      challenges: [],
      configured: true,
      records: RECORDS,
    })),
    detach: vi.fn(async () => undefined),
    ...overrides,
  };
}

const fakeChecks = (overrides: Partial<DomainChecks> = {}): DomainChecks => ({
  txtHas: vi.fn(async () => true),
  https: vi.fn(async () => true),
  ...overrides,
});

const row = (status: Status, id = "d-1"): Row => ({
  id,
  hostname: id === "d-1" ? "book.glow.in" : `${id}.glow.in`,
  status,
  token: "mz-verify-abc",
});

function setup(rows: Row[], parts: Partial<Omit<DomainCheckDeps, "client">> = {}) {
  const db = fakeDatabase(rows);
  const deps: DomainCheckDeps = {
    client: db.client,
    provider: "provider" in parts ? (parts.provider ?? null) : fakeProvider(),
    checks: parts.checks ?? fakeChecks(),
  };
  return { ...db, deps };
}

const outcomes = (recorded: { result: Record<string, unknown> }[]) =>
  recorded.map((r) => r.result.outcome);

beforeEach(() => vi.clearAllMocks());

describe("runDomainChecks", () => {
  it("takes a new domain all the way to working when everything is in place", async () => {
    const rows = [row("pending_verification")];
    const { deps, recorded, claimed } = setup(rows);
    const run = await runDomainChecks(deps, 20);
    expect(claimed).toEqual([{ p_limit: 20 }]);
    expect(outcomes(recorded)).toEqual(["verified", "attached", "active"]);
    expect(rows[0].status).toBe("active");
    expect(run).toEqual({ checked: 1, activated: 1, failed: 0, removed: 0, errors: 0 });
    expect(deps.checks.txtHas).toHaveBeenCalledWith(
      "_makerzone-verify.book.glow.in",
      "mz-verify-abc",
    );
    expect(recorded[0].result.dns_records).toEqual(RECORDS);
    expect(invalidateHostCache).toHaveBeenCalledOnce();
  });

  it("waits for the TXT record, with the records to set", async () => {
    const rows = [row("pending_verification")];
    const { deps, recorded } = setup(rows, {
      checks: fakeChecks({ txtHas: vi.fn(async () => false) }),
    });
    const run = await runDomainChecks(deps);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].result).toMatchObject({
      outcome: "failed",
      error: expect.stringContaining("_makerzone-verify.book.glow.in"),
      dns_records: RECORDS,
    });
    expect(rows[0].status).toBe("pending_verification");
    expect(run.failed).toBe(1);
  });

  it("says so when DNS couldn't be asked", async () => {
    const { deps, recorded } = setup([row("pending_verification")], {
      checks: fakeChecks({ txtHas: vi.fn(async () => null) }),
    });
    await runDomainChecks(deps);
    expect(recorded[0].result.error).toMatch(/couldn't look up the domain's DNS/);
  });

  it("without a hosting provider, a verified domain waits to be connected", async () => {
    const rows = [row("pending_verification")];
    const { deps, recorded } = setup(rows, { provider: null });
    await runDomainChecks(deps);
    expect(outcomes(recorded)).toEqual(["verified", "failed"]);
    expect(recorded[1].result.error).toMatch(/Waiting for MakerZone to connect/);
    expect(rows[0].status).toBe("verified");
  });

  it("asks for the provider's extra record, then for DNS pointing here, then for the certificate", async () => {
    const challenge = { type: "TXT", domain: "_vercel.glow.in", value: "vc=1" };
    const state = {
      attached: true,
      verified: false,
      challenges: [challenge],
      configured: false,
      records: RECORDS,
    };
    const provider = fakeProvider({ state: vi.fn(async () => state) });
    const https = vi.fn(async () => false);
    const { deps, recorded } = setup([row("ssl_pending")], {
      provider,
      checks: fakeChecks({ https }),
    });

    await runDomainChecks(deps);
    expect(recorded.at(-1)!.result).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(/extra record our hosting provider asks for/),
      provider_verification: [challenge],
    });

    state.verified = true;
    state.challenges = [];
    await runDomainChecks(deps);
    expect(recorded.at(-1)!.result.error).toBe(
      "Point the domain at MakerZone: add a CNAME record for book.glow.in with the value abc.dns.example.",
    );

    state.configured = true;
    await runDomainChecks(deps);
    expect(recorded.at(-1)!.result.error).toMatch(/secure certificate isn't ready yet/);

    https.mockResolvedValue(true);
    await runDomainChecks(deps);
    expect(recorded.at(-1)!.result.outcome).toBe("active");
  });

  it("the zone itself is told to use an A record", async () => {
    const provider = fakeProvider({
      state: vi.fn(async () => ({
        attached: true,
        verified: true,
        challenges: [],
        configured: false,
        records: { ...RECORDS, apex: "glow.in" },
      })),
    });
    const r = { ...row("ssl_pending"), hostname: "glow.in" };
    const { deps, recorded } = setup([r], { provider });
    await runDomainChecks(deps);
    expect(recorded[0].result.error).toBe(
      "Point the domain at MakerZone: add an A record for glow.in with the value 198.51.100.1.",
    );
  });

  it("connects it again when it was taken off the hosting provider", async () => {
    const state = vi
      .fn()
      .mockResolvedValueOnce({
        attached: false,
        verified: false,
        challenges: [],
        configured: false,
        records: null,
      })
      .mockResolvedValue({
        attached: true,
        verified: true,
        challenges: [],
        configured: true,
        records: RECORDS,
      });
    const provider = fakeProvider({ state });
    const { deps, recorded } = setup([row("active")], { provider });
    await runDomainChecks(deps);
    expect(provider.attach).toHaveBeenCalledWith("book.glow.in");
    expect(outcomes(recorded)).toEqual(["active"]);
  });

  it("re-checks a working domain's TXT record; a failed lookup isn't held against it", async () => {
    const removed = setup([row("active")], {
      checks: fakeChecks({ txtHas: vi.fn(async () => false) }),
    });
    await runDomainChecks(removed.deps);
    expect(removed.recorded[0].result).toMatchObject({
      outcome: "failed",
      error: expect.stringMatching(/TXT record _makerzone-verify.book.glow.in was removed/),
    });

    const unknown = setup([row("active")], {
      checks: fakeChecks({ txtHas: vi.fn(async () => null) }),
    });
    await runDomainChecks(unknown.deps);
    expect(outcomes(unknown.recorded)).toEqual(["active"]);
  });

  it("a working domain that stops opening securely is reported", async () => {
    const { deps, recorded } = setup([row("active")], {
      checks: fakeChecks({ https: vi.fn(async () => false) }),
    });
    await runDomainChecks(deps);
    expect(recorded[0].result.error).toBe(
      "Your site doesn't open securely at https://book.glow.in.",
    );
  });

  it("takes removed domains off the hosting provider", async () => {
    const rows = [row("removing")];
    const { deps, recorded } = setup(rows);
    const run = await runDomainChecks(deps);
    expect(deps.provider!.detach).toHaveBeenCalledWith("book.glow.in");
    expect(outcomes(recorded)).toEqual(["removed"]);
    expect(run.removed).toBe(1);

    const none = setup([row("removing")], { provider: null });
    await runDomainChecks(none.deps);
    expect(outcomes(none.recorded)).toEqual(["removed"]);
  });

  it("passes on what the hosting provider says, as the domain's problem", async () => {
    const provider = fakeProvider({
      attach: vi.fn(async () => {
        throw new DomainProviderError(
          "This domain is connected to another site on our hosting provider.",
        );
      }),
    });
    const { deps, recorded } = setup([row("verified")], { provider });
    await runDomainChecks(deps);
    expect(recorded[0].result).toEqual({
      outcome: "failed",
      error: "This domain is connected to another site on our hosting provider.",
    });
  });

  it("one domain's unexpected error doesn't stop the others", async () => {
    const rows = [row("verified", "d-1"), row("removing", "d-2")];
    const provider = fakeProvider({
      attach: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const { deps, recorded } = setup(rows, { provider });
    const run = await runDomainChecks(deps);
    expect(run).toMatchObject({ checked: 1, removed: 1, errors: 1 });
    expect(recorded.map((r) => r.id)).toEqual(["d-2"]);
    expect(warn).toHaveBeenCalledWith(
      "domain not checked",
      expect.objectContaining({ domain_id: "d-1" }),
    );
  });

  it("does nothing, quietly, when nothing is due", async () => {
    const { deps } = setup([]);
    expect(await runDomainChecks(deps)).toEqual({
      checked: 0,
      activated: 0,
      failed: 0,
      removed: 0,
      errors: 0,
    });
    expect(invalidateHostCache).not.toHaveBeenCalled();
  });
});

describe("checkDomainNow", () => {
  it("checks that one domain", async () => {
    const rows = [row("pending_verification", "d-1"), row("pending_verification", "d-2")];
    const { deps, claimed, recorded } = setup(rows);
    await checkDomainNow("d-2", deps);
    expect(claimed).toEqual([{ p_id: "d-2" }]);
    expect(new Set(recorded.map((r) => r.id))).toEqual(new Set(["d-2"]));
    expect(rows[1].status).toBe("active");
    expect(invalidateHostCache).toHaveBeenCalledOnce();
  });

  it("does nothing for a domain that is gone", async () => {
    const { deps, recorded } = setup([]);
    await checkDomainNow("d-9", deps);
    expect(recorded).toEqual([]);
  });
});
