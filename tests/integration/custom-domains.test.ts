/**
 * Task 12.4: custom domains through the real routes and database. The hosting
 * provider and the DNS / HTTPS checks are stand-ins (the job's steps are unit
 * tested; every database rule: pgTAP 096).
 *
 *   Kiran owns "Kiran Studio" on Professional (3 domains); Lata owns a
 *   Starter business (none); Yash owns another Professional business.
 *   Asha is a Support Admin who passed MFA; Gita is no platform admin.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { DELETE as adminDelete } from "@/app/api/v1/admin/domains/[id]/route";
import { POST as adminCheck } from "@/app/api/v1/admin/domains/[id]/check/route";
import { GET as adminList } from "@/app/api/v1/admin/domains/route";
import { POST as checkDomain } from "@/app/api/v1/domains/[id]/check/route";
import { DELETE as deleteDomain } from "@/app/api/v1/domains/[id]/route";
import { PUT as putPrimary } from "@/app/api/v1/domains/primary/route";
import { GET as listDomains, POST as postDomain } from "@/app/api/v1/domains/route";
import type { DomainChecks, DomainProvider } from "@/services/domains";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  createVerifiedPlatformAdmin,
  slug,
  userClient,
  type TestUser,
} from "./support";

const fake = vi.hoisted(() => ({
  txt: true as boolean | null,
  https: true,
  detached: [] as string[],
}));

vi.mock("@/services/domains", async (original) => {
  const actual = await original<typeof import("@/services/domains")>();
  const records = { a: ["198.51.100.1"], cname: "abc.dns.example", apex: null };
  const provider: DomainProvider = {
    name: "fake",
    records: async () => records,
    attach: async () => ({ challenges: [] }),
    state: async () => ({
      attached: true,
      verified: true,
      challenges: [],
      configured: true,
      records,
    }),
    detach: async (hostname) => {
      fake.detached.push(hostname);
    },
  };
  const checks: DomainChecks = {
    txtHas: async () => fake.txt,
    https: async () => fake.https,
  };
  return { ...actual, getDomainProvider: () => provider, getDomainChecks: () => checks };
});
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

type Domain = {
  id: string;
  hostname: string;
  status: string;
  isPrimary: boolean;
  verification: { name: string; value: string };
  lastError: string | null;
};

describe.skipIf(!INTEGRATION)("custom domains", () => {
  let kiran: TestUser, lata: TestUser, yash: TestUser, asha: TestUser, gita: TestUser;
  let studio: string, starter: string, other: string;
  const hostname = `book.${slug("kiran")}.in`;

  const provision = async (user: TestUser, name: string, plan: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(`dom-${name}`),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
      p_plan_key: plan,
    });
    if (created.error) throw created.error;
    return created.data;
  };
  const as = (user: TestUser, tenantId: string) => ({ token: user.token, tenantId });
  const list = async (user: TestUser, tenantId: string) => {
    const res = await call(listDomains, "/api/v1/domains", as(user, tenantId));
    expect(res.status).toBe(200);
    return res.json as unknown as { domains: Domain[]; limit: number };
  };
  const add = (user: TestUser, tenantId: string, value: string) =>
    call(postDomain, "/api/v1/domains", {
      ...as(user, tenantId),
      method: "POST",
      body: { hostname: value },
    });
  const check = (user: TestUser, tenantId: string, id: string) =>
    call(checkDomain, `/api/v1/domains/${id}/check`, {
      ...as(user, tenantId),
      method: "POST",
      params: { id },
    });
  /** The 30-second "check now" spacing, for the next step. */
  const forgetLastCheck = async (id: string) => {
    const { error } = await adminClient()
      .from("tenant_domains")
      .update({ last_checked_at: new Date(Date.now() - 60_000).toISOString() })
      .eq("id", id);
    if (error) throw error;
  };

  beforeAll(async () => {
    [kiran, lata, yash, asha, gita] = await Promise.all([
      createUser("kiran-dom"),
      createUser("lata-dom"),
      createUser("yash-dom"),
      createVerifiedPlatformAdmin("asha-dom", "support_admin"),
      createUser("gita-dom"),
    ]);
    [studio, starter, other] = await Promise.all([
      provision(kiran, "studio", "professional"),
      provision(lata, "starter", "starter"),
      provision(yash, "other", "professional"),
    ]);
  }, 60_000);

  it("isn't in the Starter plan", async () => {
    expect((await list(lata, starter)).limit).toBe(0);
    const res = await add(lata, starter, "book.lata-example.in");
    expect(res.status).toBe(402);
    expect(res.json.error?.code).toBe("QUOTA_EXCEEDED");
  });

  it("adds a domain, which waits for its TXT record", async () => {
    expect((await list(kiran, studio)).limit).toBe(3);
    const res = await add(kiran, studio, `https://${hostname.toUpperCase()}/book`);
    expect(res.status).toBe(201);
    const { domains } = await list(kiran, studio);
    expect(domains).toEqual([
      expect.objectContaining({
        hostname,
        status: "pending_verification",
        isPrimary: false,
        verification: {
          name: `_makerzone-verify.${hostname}`,
          value: expect.stringMatching(/^mz-verify-[0-9a-f]{32}$/),
        },
      }),
    ]);
  });

  it("refuses the same domain twice, and MakerZone's own addresses", async () => {
    const again = await add(kiran, studio, hostname);
    expect(again.status).toBe(422);
    expect(again.json.error).toMatchObject({
      code: "VALIDATION_FAILED",
      message: "This domain is already added.",
    });
    const ours = await add(kiran, studio, "anything.localhost");
    expect(ours.status).toBe(422);
  });

  it("someone else may add it while it is unverified, but can't verify it first", async () => {
    // Pending domains hold nothing: a squatter can't block the real owner.
    const squat = await add(yash, other, hostname);
    expect(squat.status).toBe(201);
    const squatId = (squat.json as unknown as { id: string }).id;

    // Kiran's TXT record is found first: verified, connected, working.
    const [mine] = (await list(kiran, studio)).domains;
    fake.txt = true;
    const checked = await check(kiran, studio, mine.id);
    expect(checked.status).toBe(200);
    expect(checked.json).toMatchObject({ hostname, status: "active", lastError: null });

    // Yash's copy now can't be verified.
    const theirs = await check(yash, other, squatId);
    expect(theirs.json).toMatchObject({
      status: "pending_verification",
      lastError: "Another business has verified this domain.",
    });
    // And nobody else can add it any more.
    const late = await add(lata, starter, hostname);
    expect(late.status).toBe(402); // Lata's plan has none, checked first
    const blocked = await add(yash, other, hostname);
    expect(blocked.json.error).toMatchObject({ message: "This domain is already added." });
  });

  it("checks now at most every 30 seconds", async () => {
    const [mine] = (await list(kiran, studio)).domains;
    const res = await check(kiran, studio, mine.id);
    expect(res.status).toBe(429);
    expect(res.json.error?.code).toBe("RATE_LIMITED");
  });

  it("another business's member can't touch it", async () => {
    const [mine] = (await list(kiran, studio)).domains;
    await forgetLastCheck(mine.id);
    const res = await call(deleteDomain, `/api/v1/domains/${mine.id}`, {
      ...as(yash, other),
      method: "DELETE",
      params: { id: mine.id },
    });
    expect(res.status).toBe(404);
  });

  it("a working domain becomes the main address", async () => {
    const [mine] = (await list(kiran, studio)).domains;
    const res = await call(putPrimary, "/api/v1/domains/primary", {
      ...as(kiran, studio),
      method: "PUT",
      body: { domainId: mine.id },
    });
    expect(res.status).toBe(204);
    expect((await list(kiran, studio)).domains[0].isPrimary).toBe(true);

    // The public site lookup now names it as the main address.
    const site = await adminClient().rpc("public_site_by_hostname", { p_hostname: hostname });
    expect(site.error).toBeNull();
    expect(site.data).toMatchObject({ primary_hostname: hostname });
  });

  it("only a working domain can be the main address", async () => {
    const second = await add(kiran, studio, `shop.${slug("kiran")}.in`);
    const id = (second.json as unknown as { id: string }).id;
    const res = await call(putPrimary, "/api/v1/domains/primary", {
      ...as(kiran, studio),
      method: "PUT",
      body: { domainId: id },
    });
    expect(res.status).toBe(409);

    // A pending one is removed at once.
    const removed = await call(deleteDomain, `/api/v1/domains/${id}`, {
      ...as(kiran, studio),
      method: "DELETE",
      params: { id },
    });
    expect(removed.status).toBe(200);
    expect(removed.json).toEqual({ status: "removed" });
  });

  it("is hidden from people who aren't platform admins", async () => {
    const res = await call(adminList, "/api/v1/admin/domains", { token: gita.token });
    expect(res.status).toBe(404);
  });

  it("support sees every business's domains, checks and removes one with a reason", async () => {
    const res = await call(adminList, `/api/v1/admin/domains?q=${encodeURIComponent(hostname)}`, {
      token: asha.token,
    });
    expect(res.status).toBe(200);
    const page = res.json as unknown as {
      items: (Domain & { business: { id: string } })[];
      total: number;
    };
    const mine = page.items.find((d) => d.business.id === studio)!;
    expect(mine).toMatchObject({ hostname, status: "active", isPrimary: true });
    expect(page.items.map((d) => d.business.id)).toContain(other);

    await forgetLastCheck(mine.id);
    const checked = await call(adminCheck, `/api/v1/admin/domains/${mine.id}/check`, {
      token: asha.token,
      method: "POST",
      params: { id: mine.id },
    });
    expect(checked.status).toBe(204);

    const noReason = await call(adminDelete, `/api/v1/admin/domains/${mine.id}`, {
      token: asha.token,
      method: "DELETE",
      params: { id: mine.id },
      body: { reason: "" },
    });
    expect(noReason.status).toBe(422);

    const removed = await call(adminDelete, `/api/v1/admin/domains/${mine.id}`, {
      token: asha.token,
      method: "DELETE",
      params: { id: mine.id },
      body: { reason: "The domain's owner asked us to." },
    });
    expect(removed.status).toBe(200);
    expect(removed.json).toEqual({ status: "removing" });

    // It stops being the main address and serving at once.
    const [after] = (await list(kiran, studio)).domains;
    expect(after).toMatchObject({ status: "removing", isPrimary: false });
    const site = await adminClient().rpc("public_site_by_hostname", { p_hostname: hostname });
    expect(site.data).toBeNull();

    // The owner is told why.
    const { data: told } = await adminClient()
      .from("notifications")
      .select("payload")
      .eq("tenant_id", studio)
      .eq("event_key", "domain.removed")
      .limit(1);
    expect(told?.[0]?.payload).toMatchObject({
      hostname,
      reason: "The domain's owner asked us to.",
    });
  });
});
