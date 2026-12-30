/**
 * Custom domains (§18.2, Task 12.4): schemas, labels, types and the DNS
 * records to show. Client-safe.
 */
import { z } from "zod";

import { normaliseHostname } from "@/lib/hostname";

export const DOMAIN_STATUSES = [
  "pending_verification",
  "verified",
  "ssl_pending",
  "active",
  "inactive",
  "removing",
] as const;
export type DomainStatus = (typeof DOMAIN_STATUSES)[number];

/** What the business's owner reads for each status. */
export const DOMAIN_STATUS_LABEL: Record<DomainStatus, string> = {
  pending_verification: "Waiting for the TXT record",
  verified: "Verified: connecting",
  ssl_pending: "Waiting for DNS and the certificate",
  active: "Working",
  inactive: "Not in use",
  removing: "Being removed",
};

export interface DomainRecordsInfo {
  a: string[];
  cname: string | null;
  apex: string | null;
}

export interface CustomDomain {
  id: string;
  hostname: string;
  status: DomainStatus;
  sslStatus: "pending" | "issued" | "failed" | null;
  isPrimary: boolean;
  /** The TXT record that proves the business controls the domain. */
  verification: { name: string; value: string };
  /** What to set to point the domain here (from the hosting provider), when known. */
  dnsRecords: DomainRecordsInfo | null;
  /** Extra records the hosting provider asks for. */
  providerVerification: { type: string; domain: string; value: string }[];
  lastError: string | null;
  failedChecks: number;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  verifiedAt: string | null;
  activatedAt: string | null;
  createdAt: string;
}

export interface CustomDomainList {
  domains: CustomDomain[];
  /** How many the business may have (plan, at most 10). */
  limit: number;
}

export interface AdminCustomDomain extends CustomDomain {
  business: { id: string; name: string; slug: string };
}

export const ADMIN_DOMAIN_PAGE_SIZE = 50;
export const ADMIN_DOMAIN_FILTERS = ["all", "problems", ...DOMAIN_STATUSES] as const;
export type AdminDomainFilter = (typeof ADMIN_DOMAIN_FILTERS)[number];

export interface AdminDomainPage {
  items: AdminCustomDomain[];
  total: number;
  page: number;
  pageSize: number;
  counts: { pending: number; waiting: number; active: number; problems: number };
}

/** Endings that can't be a business's public domain. */
const NOT_PUBLIC = [".localhost", ".local", ".internal", ".invalid", ".example", ".test", ".onion"];
const HOSTING = [".vercel.app", ".vercel-dns.com"];

/**
 * Why this can't be a custom domain, or null. platformDomain: MakerZone's own
 * (its subdomains are businesses' free addresses already).
 */
export function customDomainProblem(
  hostname: string,
  platformDomain: string,
  { allowTest = false }: { allowTest?: boolean } = {},
): string | null {
  const labels = hostname.split(".");
  if (labels.length < 2 || !/^[a-z]/.test(labels.at(-1) ?? "")) {
    return "Enter a domain, such as book.yourbusiness.com.";
  }
  if (hostname === platformDomain || hostname.endsWith(`.${platformDomain}`)) {
    return "That's a MakerZone address. Enter a domain you own.";
  }
  if (HOSTING.some((end) => hostname.endsWith(end))) return "Enter a domain you own.";
  if (NOT_PUBLIC.some((end) => hostname.endsWith(end) && !(allowTest && end === ".test"))) {
    return "Enter a public domain, such as book.yourbusiness.com.";
  }
  return null;
}

/** POST /api/v1/domains { hostname }: international names become punycode. */
export function addDomainSchema(platformDomain: string, options?: { allowTest?: boolean }) {
  return z
    .object({
      hostname: z
        .string({ error: "Enter a domain, such as book.yourbusiness.com." })
        .trim()
        .max(253, { error: "Enter a domain, such as book.yourbusiness.com." })
        // Pasted with its address: https://book.glow.in/ → book.glow.in
        .transform((value) => value.replace(/^[a-z]+:\/\//i, "").replace(/[/?#].*$/, ""))
        .transform((value, ctx) => {
          const hostname = value.includes(":") ? null : normaliseHostname(value);
          const problem = hostname
            ? customDomainProblem(hostname, platformDomain, options)
            : "Enter a domain, such as book.yourbusiness.com.";
          if (problem) {
            ctx.addIssue({ code: "custom", message: problem });
            return z.NEVER;
          }
          return hostname!;
        }),
    })
    .strict();
}
export type AddDomainInput = z.infer<ReturnType<typeof addDomainSchema>>;

/** PUT /api/v1/domains/primary { domainId }: null for the MakerZone address. */
export const primaryDomainSchema = z
  .object({ domainId: z.uuid({ error: "Choose a domain." }).nullable() })
  .strict();
export type PrimaryDomainInput = z.infer<typeof primaryDomainSchema>;

/** GET /api/v1/admin/domains?status=&q=&page= */
export const adminDomainsQuerySchema = z.object({
  status: z.enum(ADMIN_DOMAIN_FILTERS, { error: "Choose a filter." }).optional().catch(undefined),
  q: z
    .string()
    .trim()
    .max(100, { error: "Search with up to 100 characters." })
    .optional()
    .transform((v) => v || undefined),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});
export type AdminDomainsQuery = z.infer<typeof adminDomainsQuerySchema>;

/** DELETE /api/v1/admin/domains/{id} { reason } */
export const adminRemoveDomainSchema = z
  .object({
    reason: z
      .string({ error: "Say why." })
      .trim()
      .min(3, { error: "Say why, in 3 to 500 characters." })
      .max(500, { error: "Say why, in 3 to 500 characters." }),
  })
  .strict();

export interface DnsInstruction {
  type: "TXT" | "A" | "CNAME";
  /** The full name. */
  name: string;
  /** The name as most DNS providers want it: relative to the domain's zone ("@" for the top). */
  host: string | null;
  values: string[];
  purpose: string;
}

/** The part before the zone: book.glow.in in zone glow.in → book; the zone itself → @. */
function relative(name: string, apex: string | null): string | null {
  if (!apex) return null;
  if (name === apex) return "@";
  return name.endsWith(`.${apex}`) ? name.slice(0, -(apex.length + 1)) : null;
}

/** The records the owner sets, in order: prove it's theirs, then point it here. */
export function dnsInstructions(domain: CustomDomain): DnsInstruction[] {
  const apex = domain.dnsRecords?.apex ?? null;
  const steps: DnsInstruction[] = [
    {
      type: "TXT",
      name: domain.verification.name,
      host: relative(domain.verification.name, apex),
      values: [domain.verification.value],
      purpose: "Shows the domain is yours. Keep it: we check it again from time to time.",
    },
  ];
  const records = domain.dnsRecords;
  if (records) {
    const atTop = apex === domain.hostname;
    if (atTop && records.a.length > 0) {
      steps.push({
        type: "A",
        name: domain.hostname,
        host: "@",
        values: records.a,
        purpose: "Points the domain at MakerZone.",
      });
    } else if (records.cname) {
      steps.push({
        type: "CNAME",
        name: domain.hostname,
        host: relative(domain.hostname, apex),
        values: [records.cname],
        purpose: "Points the domain at MakerZone.",
      });
    }
  }
  for (const challenge of domain.providerVerification) {
    steps.push({
      type: challenge.type === "TXT" ? "TXT" : "CNAME",
      name: challenge.domain,
      host: relative(challenge.domain, apex),
      values: [challenge.value],
      purpose: "Our hosting provider asks for this one too, because the domain was used elsewhere.",
    });
  }
  return steps;
}
