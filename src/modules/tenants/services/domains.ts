/**
 * Custom domains (Task 12.4) through the database functions: a business's
 * own (business_admin.settings.view / .manage, checked again in the
 * database) and every business's for platform admins with MFA.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseError } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

import {
  ADMIN_DOMAIN_PAGE_SIZE,
  DOMAIN_STATUSES,
  type AdminCustomDomain,
  type AdminDomainPage,
  type AdminDomainsQuery,
  type CustomDomain,
  type CustomDomainList,
} from "../domains";

type Client = SupabaseClient<Database>;

const domainFields = {
  id: z.string(),
  hostname: z.string(),
  status: z.enum(DOMAIN_STATUSES),
  ssl_status: z.enum(["pending", "issued", "failed"]).nullable(),
  is_primary: z.boolean(),
  verification: z.object({ name: z.string(), value: z.string() }),
  dns_records: z
    .object({
      a: z.array(z.string()).catch([]),
      cname: z.string().nullable().catch(null),
      apex: z.string().nullable().catch(null),
    })
    .nullable(),
  provider_verification: z.array(
    z.object({ type: z.string(), domain: z.string(), value: z.string() }),
  ),
  last_error: z.string().nullable(),
  failed_checks: z.number(),
  last_checked_at: z.string().nullable(),
  next_check_at: z.string().nullable(),
  verified_at: z.string().nullable(),
  activated_at: z.string().nullable(),
  created_at: z.string(),
};
type DomainRow = z.infer<z.ZodObject<typeof domainFields>>;

const toDomain = (d: DomainRow): CustomDomain => ({
  id: d.id,
  hostname: d.hostname,
  status: d.status,
  sslStatus: d.ssl_status,
  isPrimary: d.is_primary,
  verification: d.verification,
  dnsRecords: d.dns_records,
  providerVerification: d.provider_verification,
  lastError: d.last_error,
  failedChecks: d.failed_checks,
  lastCheckedAt: d.last_checked_at,
  nextCheckAt: d.next_check_at,
  verifiedAt: d.verified_at,
  activatedAt: d.activated_at,
  createdAt: d.created_at,
});

const listSchema = z
  .object({ domains: z.array(z.object(domainFields).transform(toDomain)), limit: z.number() })
  .transform((l): CustomDomainList => l);

const adminPageSchema = z.object({
  items: z.array(
    z
      .object({
        ...domainFields,
        business: z.object({ id: z.string(), name: z.string(), slug: z.string() }),
      })
      .transform((d): AdminCustomDomain => ({ ...toDomain(d), business: d.business })),
  ),
  total: z.number(),
  counts: z.object({
    pending: z.number(),
    waiting: z.number(),
    active: z.number(),
    problems: z.number(),
  }),
});

function parse<T>(schema: z.ZodType<T>, data: unknown, fn: string): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      message: `${fn} returned an unexpected shape`,
      cause: parsed.error,
    });
  }
  return parsed.data;
}

const sentence = (message: string) => {
  const text = message.charAt(0).toUpperCase() + message.slice(1);
  return /[.!?]$/.test(text) ? text : `${text}.`;
};

/** Database errors of the domain functions → AppError. */
export function domainError(error: DatabaseError): AppError {
  return toAppErrorFromDatabase(error, {
    codes: {
      "22023": (e) => {
        const match = /^([a-z_]+): ([\s\S]*)$/.exec(e.message);
        const message = sentence(match ? match[2] : e.message);
        return new AppError("VALIDATION_FAILED", {
          message,
          ...(match ? { details: { issues: [{ path: match[1], message }] } } : {}),
          cause: e,
        });
      },
      P0002: (e) => new AppError("NOT_FOUND", { message: "Domain not found.", cause: e }),
      MZ016: (e) => {
        const limit = Number(/"limit"\s*:\s*(\d+)/.exec(e.details ?? "")?.[1]);
        return new AppError("QUOTA_EXCEEDED", {
          message:
            limit === 0
              ? "Your plan doesn't include custom domains. Upgrade to add one."
              : Number.isFinite(limit)
                ? `Your plan allows ${limit} custom ${limit === 1 ? "domain" : "domains"}. Remove one or upgrade to add another.`
                : "Your plan's custom domain limit is reached.",
          details: { metric: "custom_domains", ...(Number.isFinite(limit) ? { limit } : {}) },
          cause: e,
        });
      },
      // Only a working domain can be the main address.
      MZ033: (e) => new AppError("CONFLICT", { message: sentence(e.message), cause: e }),
      // Checked a moment ago.
      MZ034: (e) => new AppError("RATE_LIMITED", { message: sentence(e.message), cause: e }),
    },
  });
}

// ── The business's own ────────────────────────────────────────────────────
export async function listCustomDomains(
  client: Client,
  tenantId: string,
): Promise<CustomDomainList> {
  const { data, error } = await client.rpc("list_custom_domains", { p_tenant_id: tenantId });
  if (error) throw domainError(error);
  return parse(listSchema, data, "list_custom_domains");
}

/** Waits for its TXT record. Returns the id. */
export async function addCustomDomain(
  client: Client,
  tenantId: string,
  hostname: string,
): Promise<string> {
  const { data, error } = await client.rpc("add_custom_domain", {
    p_tenant_id: tenantId,
    p_hostname: hostname,
  });
  if (error) throw domainError(error);
  return data;
}

/** "removed", or "removing" while it is taken off the hosting provider. */
export async function removeCustomDomain(
  client: Client,
  tenantId: string,
  id: string,
): Promise<"removed" | "removing"> {
  const { data, error } = await client.rpc("remove_custom_domain", {
    p_tenant_id: tenantId,
    p_id: id,
  });
  if (error) throw domainError(error);
  return data === "removed" ? "removed" : "removing";
}

/** null: the MakerZone address is the main one again. */
export async function setPrimaryDomain(
  client: Client,
  tenantId: string,
  id: string | null,
): Promise<void> {
  const { error } = await client.rpc("set_primary_custom_domain", {
    p_tenant_id: tenantId,
    ...(id ? { p_id: id } : {}),
  });
  if (error) throw domainError(error);
}

/** Allowed? (at most every 30 seconds). The caller then runs the check. */
export async function requestDomainCheck(client: Client, tenantId: string, id: string) {
  const { error } = await client.rpc("request_custom_domain_check", {
    p_tenant_id: tenantId,
    p_id: id,
  });
  if (error) throw domainError(error);
}

// ── Platform admins ───────────────────────────────────────────────────────
export async function adminListDomains(
  client: Client,
  query: AdminDomainsQuery,
): Promise<AdminDomainPage> {
  const page = query.page ?? 1;
  const { data, error } = await client.rpc("admin_list_custom_domains", {
    p_status: query.status,
    p_query: query.q,
    p_limit: ADMIN_DOMAIN_PAGE_SIZE,
    p_offset: (page - 1) * ADMIN_DOMAIN_PAGE_SIZE,
  });
  if (error) throw domainError(error);
  const parsed = parse(adminPageSchema, data, "admin_list_custom_domains");
  return { ...parsed, page, pageSize: ADMIN_DOMAIN_PAGE_SIZE };
}

export async function adminRequestDomainCheck(client: Client, id: string): Promise<void> {
  const { error } = await client.rpc("admin_request_domain_check", { p_id: id });
  if (error) throw domainError(error);
}

/** Audited; the business's owners are told why. */
export async function adminRemoveDomain(
  client: Client,
  id: string,
  reason: string,
): Promise<"removed" | "removing"> {
  const { data, error } = await client.rpc("admin_remove_custom_domain", {
    p_id: id,
    p_reason: reason,
  });
  if (error) throw domainError(error);
  return data === "removed" ? "removed" : "removing";
}
