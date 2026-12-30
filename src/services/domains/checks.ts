/**
 * The checks a custom domain must pass besides the hosting provider's
 * (Task 12.4): its TXT record, and the site opening over HTTPS.
 */
import "server-only";

import { Resolver } from "node:dns/promises";

export interface DomainChecks {
  /** Whether a TXT record at name has this value; null when DNS couldn't be asked. */
  txtHas(name: string, value: string): Promise<boolean | null>;
  /** Whether https://{hostname}/api/health answers as this app does, with a valid certificate. */
  https(hostname: string): Promise<boolean>;
}

const NOT_THERE = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);

export function createLiveChecks(options: { fetch?: typeof fetch } = {}): DomainChecks {
  const doFetch = options.fetch ?? fetch;
  return {
    async txtHas(name, value) {
      const resolver = new Resolver({ timeout: 5_000, tries: 2 });
      try {
        // A long TXT value comes in chunks of 255 characters.
        const values = (await resolver.resolveTxt(name)).map((chunks) => chunks.join("").trim());
        return values.includes(value);
      } catch (error) {
        if (NOT_THERE.has((error as { code?: string }).code ?? "")) return false;
        return null;
      }
    },

    async https(hostname) {
      try {
        const response = await doFetch(`https://${hostname}/api/health`, {
          redirect: "manual",
          cache: "no-store",
          signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) return false;
        const body = (await response.json()) as { status?: unknown };
        return body.status === "ok";
      } catch {
        // Includes an invalid or missing certificate: fetch refuses the connection.
        return false;
      }
    },
  };
}
