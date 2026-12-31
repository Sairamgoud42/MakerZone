import { describe, expect, it } from "vitest";

import {
  addDomainSchema,
  adminDomainsQuerySchema,
  adminRemoveDomainSchema,
  customDomainProblem,
  dnsInstructions,
  primaryDomainSchema,
  type CustomDomain,
} from "./domains";

const PLATFORM = "makerzone.app";
const schema = addDomainSchema(PLATFORM);
const hostnameOf = (input: unknown) => schema.safeParse({ hostname: input });
const messageOf = (input: unknown) => {
  const parsed = hostnameOf(input);
  return parsed.success ? null : parsed.error.issues[0]?.message;
};

describe("addDomainSchema", () => {
  it("takes a domain however it is pasted", () => {
    expect(hostnameOf("Book.Glow.in").data?.hostname).toBe("book.glow.in");
    expect(hostnameOf("  https://book.glow.in/services?x=1 ").data?.hostname).toBe("book.glow.in");
    expect(hostnameOf("book.glow.in.").data?.hostname).toBe("book.glow.in");
    expect(hostnameOf("glow.co.in").data?.hostname).toBe("glow.co.in");
  });

  it("turns international names into punycode", () => {
    expect(hostnameOf("bücher.example.de").data?.hostname).toBe("xn--bcher-kva.example.de");
  });

  it("refuses what isn't a domain", () => {
    for (const bad of [
      "",
      "glow",
      "book glow.in",
      "book.glow.in:8443",
      "192.168.1.10",
      "-a.glow.in",
    ]) {
      expect(messageOf(bad), bad).toBe("Enter a domain, such as book.yourbusiness.com.");
    }
    expect(messageOf(`${"a".repeat(250)}.in`)).toBe(
      "Enter a domain, such as book.yourbusiness.com.",
    );
    expect(schema.safeParse({ hostname: "book.glow.in", extra: 1 }).success).toBe(false);
  });

  it("refuses MakerZone's own addresses and the hosting provider's", () => {
    expect(messageOf("makerzone.app")).toBe("That's a MakerZone address. Enter a domain you own.");
    expect(messageOf("glow.makerzone.app")).toBe(
      "That's a MakerZone address. Enter a domain you own.",
    );
    expect(messageOf("glow.vercel.app")).toBe("Enter a domain you own.");
    // Only whole labels count: notmakerzone.app is someone else's domain.
    expect(messageOf("notmakerzone.app")).toBeNull();
  });

  it("refuses names that aren't on the public internet, except .test in development", () => {
    for (const bad of [
      "glow.localhost",
      "printer.local",
      "glow.internal",
      "glow.test",
      "x.onion",
    ]) {
      expect(messageOf(bad), bad).toBe("Enter a public domain, such as book.yourbusiness.com.");
    }
    const dev = addDomainSchema(PLATFORM, { allowTest: true });
    expect(dev.safeParse({ hostname: "book.glow.test" }).data?.hostname).toBe("book.glow.test");
    expect(dev.safeParse({ hostname: "glow.localhost" }).success).toBe(false);
  });
});

describe("customDomainProblem", () => {
  it("is null for a public domain", () => {
    expect(customDomainProblem("book.glow.in", PLATFORM)).toBeNull();
  });
});

describe("the other schemas", () => {
  it("primary: a domain id, or null for the MakerZone address", () => {
    expect(primaryDomainSchema.parse({ domainId: null })).toEqual({ domainId: null });
    expect(primaryDomainSchema.safeParse({ domainId: "nope" }).success).toBe(false);
  });

  it("admin list: unknown filters fall back to all; a blank search is no search", () => {
    expect(adminDomainsQuerySchema.parse({ status: "problems", q: " glow ", page: "2" })).toEqual({
      status: "problems",
      q: "glow",
      page: 2,
    });
    expect(adminDomainsQuerySchema.parse({ status: "bogus", q: "" })).toEqual({
      status: undefined,
      q: undefined,
    });
  });

  it("admin removal needs a reason", () => {
    expect(adminRemoveDomainSchema.safeParse({ reason: "  " }).success).toBe(false);
    expect(adminRemoveDomainSchema.parse({ reason: " Not theirs " })).toEqual({
      reason: "Not theirs",
    });
  });
});

const domain = (overrides: Partial<CustomDomain> = {}): CustomDomain => ({
  id: "d-1",
  hostname: "book.glow.in",
  status: "pending_verification",
  sslStatus: null,
  isPrimary: false,
  verification: { name: "_makerzone-verify.book.glow.in", value: "mz-verify-abc" },
  dnsRecords: null,
  providerVerification: [],
  lastError: null,
  failedChecks: 0,
  lastCheckedAt: null,
  nextCheckAt: null,
  verifiedAt: null,
  activatedAt: null,
  createdAt: "2026-12-30T06:00:00Z",
  ...overrides,
});

describe("dnsInstructions", () => {
  it("starts with the TXT record; the full name until the zone is known", () => {
    expect(dnsInstructions(domain())).toEqual([
      {
        type: "TXT",
        name: "_makerzone-verify.book.glow.in",
        host: null,
        values: ["mz-verify-abc"],
        purpose: expect.stringContaining("Shows the domain is yours"),
      },
    ]);
  });

  it("a subdomain points with a CNAME, names relative to the zone", () => {
    const steps = dnsInstructions(
      domain({
        dnsRecords: { a: ["76.76.21.21"], cname: "cname.example-dns.com", apex: "glow.in" },
      }),
    );
    expect(steps.map((s) => [s.type, s.host, s.values])).toEqual([
      ["TXT", "_makerzone-verify.book", ["mz-verify-abc"]],
      ["CNAME", "book", ["cname.example-dns.com"]],
    ]);
  });

  it("the zone itself points with A records at @", () => {
    const steps = dnsInstructions(
      domain({
        hostname: "glow.in",
        verification: { name: "_makerzone-verify.glow.in", value: "mz-verify-abc" },
        dnsRecords: { a: ["76.76.21.21"], cname: "cname.example-dns.com", apex: "glow.in" },
      }),
    );
    expect(steps.map((s) => [s.type, s.host, s.values])).toEqual([
      ["TXT", "_makerzone-verify", ["mz-verify-abc"]],
      ["A", "@", ["76.76.21.21"]],
    ]);
  });

  it("adds what the hosting provider asks for", () => {
    const steps = dnsInstructions(
      domain({
        dnsRecords: { a: [], cname: "cname.example-dns.com", apex: "glow.in" },
        providerVerification: [
          { type: "TXT", domain: "_vercel.glow.in", value: "vc-domain-verify=x" },
        ],
      }),
    );
    expect(steps.at(-1)).toMatchObject({
      type: "TXT",
      host: "_vercel",
      values: ["vc-domain-verify=x"],
    });
  });
});
