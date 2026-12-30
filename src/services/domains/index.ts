/**
 * Custom domain adapters (§28: infrastructure adapters live in src/services).
 *
 *   DOMAINS_VERCEL_TOKEN and DOMAINS_VERCEL_PROJECT_ID set → Vercel
 *   next dev without them → a local stand-in: attached, configured and secure
 *     at once, and *.test domains pass the TXT check (try one with a hosts entry)
 *   otherwise → none: domains are verified but wait to be attached
 */
import "server-only";

import { serverEnv } from "@/lib/env/server";

import { createLiveChecks, type DomainChecks } from "./checks";
import type { DomainProvider } from "./types";
import { createVercelProvider } from "./vercel";

export type { DomainChecks } from "./checks";
export {
  DomainProviderError,
  type DomainProvider,
  type DomainRecords,
  type DomainState,
  type ProviderChallenge,
} from "./types";
export { createVercelProvider } from "./vercel";
export { createLiveChecks } from "./checks";

const isDevelopment = () => serverEnv.NODE_ENV === "development";

/** Under next dev without Vercel: everything is ready at once. */
export const localDomainProvider: DomainProvider = {
  name: "local",
  records: async () => null,
  attach: async () => ({ challenges: [] }),
  state: async () => ({
    attached: true,
    verified: true,
    challenges: [],
    configured: true,
    records: null,
  }),
  detach: async () => undefined,
};

let provider: DomainProvider | null | undefined;

export function getDomainProvider(): DomainProvider | null {
  if (provider !== undefined) return provider;
  const { DOMAINS_VERCEL_TOKEN: token, DOMAINS_VERCEL_PROJECT_ID: projectId } = serverEnv;
  provider =
    token && projectId
      ? createVercelProvider({ token, projectId, teamId: serverEnv.DOMAINS_VERCEL_TEAM_ID })
      : isDevelopment()
        ? localDomainProvider
        : null;
  return provider;
}

/** Live DNS and HTTPS checks; under next dev without Vercel, *.test domains pass both. */
export function getDomainChecks(): DomainChecks {
  const live = createLiveChecks();
  if (!isDevelopment() || getDomainProvider()?.name !== "local") return live;
  return {
    txtHas: async (name, value) => (name.endsWith(".test") ? true : live.txtHas(name, value)),
    https: async () => true,
  };
}
