/**
 * HostnameResolver (§18.1): Host header → request context.
 *
 * classifyHost() sorts the host without I/O; business hosts (slug subdomains
 * and custom domains) are then confirmed through public_site_by_slug /
 * public_site_by_hostname. Results are cached in memory for a short time
 * (per server instance): found sites for 60 s, misses for 10 s, errors never.
 * Lookups that fail answer "unknown" (404): a host never falls back to a business.
 *
 * Expiry runs on performance.now() (a monotonic clock), not Date.now(): the
 * business-site pages call findSiteBySlug while Next.js prerenders them, and
 * reading the current time there is a Cache Components error (Next.js doesn't
 * guard performance.now(), which is for measuring elapsed time).
 */
import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { publicEnv } from "@/lib/env/public";
import { serverEnv } from "@/lib/env/server";
import { classifyHost, hostsOf, type HostConfig } from "@/lib/hostname";
import { logger } from "@/lib/logger";
import type { Database } from "@/types/database";

export interface PublicSite {
  tenantId: string;
  slug: string;
  displayName: string;
  businessType: string;
  primaryColour: string | null;
  theme: "light" | "dark" | "system";
  /** The business's primary custom domain, if it has one (for canonical links). */
  primaryHostname: string | null;
  /** Names the current logo / favicon (Task 12.5): brandingImagePath(); null without one. */
  logoVersion: string | null;
  faviconVersion: string | null;
}

export type HostContext =
  | { kind: "workspace" | "admin" | "marketing" | "unknown"; hostname: string }
  | { kind: "tenant"; hostname: string; site: PublicSite };

const siteSchema = z
  .object({
    tenant_id: z.string(),
    slug: z.string(),
    display_name: z.string(),
    business_type: z.string(),
    primary_colour: z.string().nullable(),
    theme: z.enum(["light", "dark", "system"]),
    primary_hostname: z.string().nullable(),
    // Optional: a database without migration 20270116090000 still resolves sites.
    logo_version: z.string().nullish(),
    favicon_version: z.string().nullish(),
  })
  .transform((s): PublicSite => ({
    tenantId: s.tenant_id,
    slug: s.slug,
    displayName: s.display_name,
    businessType: s.business_type,
    primaryColour: s.primary_colour,
    theme: s.theme,
    primaryHostname: s.primary_hostname,
    logoVersion: s.logo_version ?? null,
    faviconVersion: s.favicon_version ?? null,
  }));

let hostConfig: HostConfig | undefined;

/** The platform domain and the hosts that serve the workspace. */
export function getHostConfig(): HostConfig {
  hostConfig ??= {
    platformDomain: publicEnv.NEXT_PUBLIC_PLATFORM_DOMAIN,
    workspaceHosts: [
      ...hostsOf([
        publicEnv.NEXT_PUBLIC_APP_URL,
        serverEnv.VERCEL_URL,
        serverEnv.VERCEL_BRANCH_URL,
        serverEnv.VERCEL_PROJECT_PRODUCTION_URL,
      ]),
      // Local development also answers on the loopback address.
      ...(publicEnv.NEXT_PUBLIC_PLATFORM_DOMAIN === "localhost" ? ["127.0.0.1"] : []),
    ],
  };
  return hostConfig;
}

// ── Cache ─────────────────────────────────────────────────────────────────
const FOUND_TTL_MS = 60_000;
const MISSING_TTL_MS = 10_000;
const MAX_ENTRIES = 1_000;
const cache = new Map<string, { site: PublicSite | null; expires: number }>();

/** Forget cached lookups (after a slug, domain or status change). No key: everything. */
export function invalidateHostCache(key?: string): void {
  if (key) cache.delete(key);
  else cache.clear();
}

let anonClient: SupabaseClient<Database> | undefined;
function client(): SupabaseClient<Database> {
  anonClient ??= createClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      // The proxy waits on this: never longer than 3 s.
      global: {
        fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(3000) }),
      },
    },
  );
  return anonClient;
}

async function lookUp(key: string, find: () => Promise<unknown>): Promise<PublicSite | null> {
  const cached = cache.get(key);
  if (cached && cached.expires > performance.now()) return cached.site;

  const data = await find();
  const parsed = data == null ? null : siteSchema.safeParse(data);
  if (parsed && !parsed.success) throw new Error("public site lookup returned an unexpected shape");
  const site = parsed?.data ?? null;

  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  cache.set(key, { site, expires: performance.now() + (site ? FOUND_TTL_MS : MISSING_TTL_MS) });
  return site;
}

/** The active business with this slug, or null. Cached. */
export function findSiteBySlug(slug: string): Promise<PublicSite | null> {
  return lookUp(`slug:${slug}`, async () => {
    const { data, error } = await client().rpc("public_site_by_slug", { p_slug: slug });
    if (error) throw error;
    return data;
  });
}

/** The business whose verified, active custom domain this is, or null. Cached. */
export function findSiteByHostname(hostname: string): Promise<PublicSite | null> {
  return lookUp(`host:${hostname}`, async () => {
    const { data, error } = await client().rpc("public_site_by_hostname", { p_hostname: hostname });
    if (error) throw error;
    return data;
  });
}

export async function resolveHost(host: string | null): Promise<HostContext> {
  const hostClass = classifyHost(host, getHostConfig());
  if (hostClass.kind !== "tenant-slug" && hostClass.kind !== "custom-domain") return hostClass;

  try {
    const site =
      hostClass.kind === "tenant-slug"
        ? await findSiteBySlug(hostClass.slug)
        : await findSiteByHostname(hostClass.hostname);
    return site
      ? { kind: "tenant", hostname: hostClass.hostname, site }
      : { kind: "unknown", hostname: hostClass.hostname };
  } catch (err) {
    logger.error("hostname lookup failed", { hostname: hostClass.hostname, err });
    return { kind: "unknown", hostname: hostClass.hostname };
  }
}
