import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import {
  addCustomDomain,
  adminListDomains,
  adminRemoveDomain,
  domainError,
  listCustomDomains,
  removeCustomDomain,
  setPrimaryDomain,
} from "./domains";

const client = (reply: { data?: unknown; error?: unknown }) => {
  const rpc = vi.fn().mockResolvedValue({ data: reply.data ?? null, error: reply.error ?? null });
  return { rpc, client: { rpc } as unknown as SupabaseClient<Database> };
};

const TENANT = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const ID = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";
const ROW = {
  id: ID,
  hostname: "book.glow.in",
  status: "ssl_pending",
  ssl_status: "pending",
  is_primary: false,
  verification: { name: "_makerzone-verify.book.glow.in", value: "mz-verify-abc" },
  dns_records: { a: ["198.51.100.1"], cname: "abc.dns.example", apex: "glow.in" },
  provider_verification: [],
  last_error: "The secure certificate isn't ready yet.",
  failed_checks: 0,
  last_checked_at: "2026-12-30T06:00:00+00:00",
  next_check_at: "2026-12-30T06:05:00+00:00",
  verified_at: "2026-12-30T05:55:00+00:00",
  activated_at: null,
  created_at: "2026-12-30T05:50:00+00:00",
};

describe("custom domain services", () => {
  it("lists the business's domains in camelCase, with its limit", async () => {
    const { rpc, client: c } = client({ data: { domains: [ROW], limit: 3 } });
    const list = await listCustomDomains(c, TENANT);
    expect(rpc).toHaveBeenCalledWith("list_custom_domains", { p_tenant_id: TENANT });
    expect(list.limit).toBe(3);
    expect(list.domains[0]).toMatchObject({
      hostname: "book.glow.in",
      status: "ssl_pending",
      sslStatus: "pending",
      isPrimary: false,
      dnsRecords: { cname: "abc.dns.example", apex: "glow.in" },
      lastError: "The secure certificate isn't ready yet.",
      verifiedAt: "2026-12-30T05:55:00+00:00",
    });
  });

  it("refuses an unexpected shape", async () => {
    const { client: c } = client({ data: { domains: [{ id: ID }], limit: 3 } });
    await expect(listCustomDomains(c, TENANT)).rejects.toMatchObject({ code: "INTERNAL" });
  });

  it("adds, removes and sets the main address through the database", async () => {
    const add = client({ data: ID });
    expect(await addCustomDomain(add.client, TENANT, "book.glow.in")).toBe(ID);
    expect(add.rpc).toHaveBeenCalledWith("add_custom_domain", {
      p_tenant_id: TENANT,
      p_hostname: "book.glow.in",
    });

    expect(await removeCustomDomain(client({ data: "removing" }).client, TENANT, ID)).toBe(
      "removing",
    );
    expect(await removeCustomDomain(client({ data: "removed" }).client, TENANT, ID)).toBe(
      "removed",
    );

    const main = client({});
    await setPrimaryDomain(main.client, TENANT, null);
    expect(main.rpc).toHaveBeenCalledWith("set_primary_custom_domain", { p_tenant_id: TENANT });
    await setPrimaryDomain(main.client, TENANT, ID);
    expect(main.rpc).toHaveBeenLastCalledWith("set_primary_custom_domain", {
      p_tenant_id: TENANT,
      p_id: ID,
    });
  });

  it("admin: a page of every business's domains", async () => {
    const counts = { pending: 1, waiting: 2, active: 3, problems: 0 };
    const business = { id: TENANT, name: "Glow", slug: "glow" };
    const { rpc, client: c } = client({
      data: { items: [{ ...ROW, business }], total: 51, counts },
    });
    const page = await adminListDomains(c, { status: "problems", q: "glow", page: 2 });
    expect(rpc).toHaveBeenCalledWith("admin_list_custom_domains", {
      p_status: "problems",
      p_query: "glow",
      p_limit: 50,
      p_offset: 50,
    });
    expect(page).toMatchObject({ total: 51, page: 2, pageSize: 50, counts });
    expect(page.items[0].business).toEqual(business);

    const remove = client({ data: "removing" });
    expect(await adminRemoveDomain(remove.client, ID, "Not theirs")).toBe("removing");
    expect(remove.rpc).toHaveBeenCalledWith("admin_remove_custom_domain", {
      p_id: ID,
      p_reason: "Not theirs",
    });
  });
});

describe("domainError", () => {
  it("puts hostname problems on the field", () => {
    expect(
      domainError({ code: "22023", message: "hostname: another business uses this domain" }),
    ).toMatchObject({
      code: "VALIDATION_FAILED",
      message: "Another business uses this domain.",
      details: { issues: [{ path: "hostname", message: "Another business uses this domain." }] },
    });
  });

  it("says what the plan allows", () => {
    expect(
      domainError({
        code: "MZ016",
        message: "limit",
        details: '{"metric":"custom_domains","limit":0}',
      }),
    ).toMatchObject({
      code: "QUOTA_EXCEEDED",
      message: "Your plan doesn't include custom domains. Upgrade to add one.",
    });
    expect(
      domainError({
        code: "MZ016",
        message: "limit",
        details: '{"metric":"custom_domains","limit":1}',
      }),
    ).toMatchObject({ message: expect.stringMatching(/^Your plan allows 1 custom domain\./) });
    expect(
      domainError({
        code: "MZ016",
        message: "limit",
        details: '{"metric":"custom_domains","limit":3}',
      }),
    ).toMatchObject({ message: expect.stringMatching(/^Your plan allows 3 custom domains\./) });
  });

  it("maps the rest", () => {
    expect(domainError({ code: "P0002", message: "domain not found" })).toMatchObject({
      code: "NOT_FOUND",
      message: "Domain not found.",
    });
    expect(
      domainError({ code: "MZ033", message: "only a working domain can be the main address" }),
    ).toMatchObject({
      code: "CONFLICT",
      message: "Only a working domain can be the main address.",
    });
    expect(
      domainError({ code: "MZ034", message: "checked a moment ago: try again in a minute" }),
    ).toMatchObject({
      code: "RATE_LIMITED",
      message: "Checked a moment ago: try again in a minute.",
    });
    expect(domainError({ code: "42501", message: "permission denied" })).toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
