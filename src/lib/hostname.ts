/**
 * Hostname classification (§18.1), the first half of the HostnameResolver.
 * Pure (no I/O) so the proxy, services and tests share it; the database
 * lookup for business hosts is in modules/tenants (hostname-resolver.ts).
 *
 *   app.<platform>, the app URL's host, Vercel deployment hosts → workspace
 *   admin.<platform>                                           → admin
 *   <platform>, www., help.                                    → marketing
 *   other platform words (api., auth., cdn., …)                → unknown (404)
 *   <slug>.<platform>                                          → tenant slug (looked up)
 *   anything else                                              → custom domain (looked up)
 *
 * A Host header is never trusted on its own: slugs and custom domains only
 * count once the database confirms an active business / verified domain.
 */

export type HostClass =
  | { kind: "workspace" | "admin" | "marketing" | "unknown"; hostname: string }
  | { kind: "tenant-slug"; hostname: string; slug: string }
  | { kind: "custom-domain"; hostname: string };

export interface HostConfig {
  /** e.g. "makerzone.in"; "localhost" in development. */
  platformDomain: string;
  /** Extra hosts that serve the workspace (the app URL's host, Vercel deployment URLs). */
  workspaceHosts: readonly string[];
}

const MARKETING = new Set(["www", "help"]);

/**
 * Labels that are never a business (mirrors tenants_slug_not_reserved). A
 * request for one of these that is not a platform host above gets a 404.
 */
const RESERVED = new Set([
  "app", "admin", "api", "auth", "login", "logout", "signup", "register", "help", "support",
  "docs", "blog", "status", "mail", "email", "smtp", "static", "assets", "cdn", "media", "files",
  "img", "book", "store", "shop", "billing", "pay", "payments", "dashboard", "account", "staging",
  "stage", "dev", "test", "demo", "preview", "sandbox", "makerzone", "platform", "system", "root",
  "null", "undefined", "www",
]); // prettier-ignore

const SLUG = /^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])$/;
const HOSTNAME = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Lowercase, no port, no trailing dot, punycode for international names.
 * Returns null for anything that is not a plain DNS hostname (IPs, garbage).
 */
export function normaliseHostname(host: string | null | undefined): string | null {
  // Only host[:port]: no userinfo, path or spaces that URL parsing would strip.
  if (!host || !/^[^\s@/\\?#]+$/.test(host.trim())) return null;
  let hostname: string;
  try {
    hostname = new URL(`http://${host.trim()}`).hostname;
  } catch {
    return null;
  }
  hostname = hostname.replace(/\.$/, "");
  if (hostname.length > 253 || !HOSTNAME.test(hostname)) return null;
  return hostname;
}

/** Hosts from URLs or bare hosts ("x.vercel.app"), normalised; invalid ones dropped. */
export function hostsOf(values: readonly (string | undefined)[]): string[] {
  return values.flatMap((value) => {
    if (!value) return [];
    const host = /^https?:\/\//.test(value) ? new URL(value).host : value;
    const hostname = normaliseHostname(host);
    return hostname ? [hostname] : [];
  });
}

export function classifyHost(host: string | null | undefined, config: HostConfig): HostClass {
  const hostname = normaliseHostname(host);
  if (!hostname) return { kind: "unknown", hostname: host ?? "" };

  const platform = config.platformDomain;
  if (config.workspaceHosts.includes(hostname)) return { kind: "workspace", hostname };
  if (hostname === platform) return { kind: "marketing", hostname };

  if (hostname.endsWith(`.${platform}`)) {
    const label = hostname.slice(0, -(platform.length + 1));
    if (label === "app") return { kind: "workspace", hostname };
    if (label === "admin") return { kind: "admin", hostname };
    if (MARKETING.has(label)) return { kind: "marketing", hostname };
    // One label only: <slug>.<platform>. Deeper names are not businesses.
    if (RESERVED.has(label) || !SLUG.test(label) || label.includes("--")) {
      return { kind: "unknown", hostname };
    }
    return { kind: "tenant-slug", hostname, slug: label };
  }

  // A custom domain needs a dot (no bare intranet names) and is never localhost.
  if (!hostname.includes(".") || hostname.endsWith(".localhost")) {
    return { kind: "unknown", hostname };
  }
  return { kind: "custom-domain", hostname };
}
