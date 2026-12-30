/**
 * Vercel Domains (§18.2, Task 12.4): custom domains on the project that serves
 * the app, through Vercel's REST API.
 *
 *   POST   /v10/projects/{project}/domains                 attach (409: already there or elsewhere)
 *   GET    /v9/projects/{project}/domains/{domain}         { verified, verification[], apexName }
 *   POST   /v9/projects/{project}/domains/{domain}/verify  ask Vercel to check its challenge again
 *   DELETE /v9/projects/{project}/domains/{domain}         detach
 *   GET    /v6/domains/{domain}/config?projectIdOrName=    { misconfigured, recommendedIPv4, recommendedCNAME }
 *
 * "misconfigured: false" means DNS points at Vercel and it can make the
 * certificate. The DNS values come from Vercel (rank 1 recommended), not code.
 */
import "server-only";

import { logger } from "@/lib/logger";

import {
  DomainProviderError,
  type DomainProvider,
  type DomainRecords,
  type DomainState,
  type ProviderChallenge,
} from "./types";

const API = "https://api.vercel.com";

export interface VercelConfig {
  token: string;
  projectId: string;
  teamId?: string;
  fetch?: typeof fetch;
}

class VercelApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = "VercelApiError";
  }
}

type Json = Record<string, unknown>;

const challengesOf = (body: Json): ProviderChallenge[] =>
  Array.isArray(body.verification)
    ? body.verification
        .filter((v): v is Json => typeof v === "object" && v !== null)
        .map((v) => ({ type: String(v.type), domain: String(v.domain), value: String(v.value) }))
    : [];

/** Rank 1 first: { rank, value }[]. */
function preferred<T>(list: unknown): T | undefined {
  if (!Array.isArray(list)) return undefined;
  const ranked = list
    .filter(
      (x): x is { rank: number; value: T } => typeof x === "object" && x !== null && "value" in x,
    )
    .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  return ranked[0]?.value;
}

/** The DNS values Vercel recommends, from a domain's config. */
function recordsOf(config: Json, apex: string | null): DomainRecords {
  const a = preferred<string[]>(config.recommendedIPv4);
  const cname = preferred<string>(config.recommendedCNAME);
  return {
    a: Array.isArray(a) ? a.map(String) : [],
    cname: typeof cname === "string" ? cname.replace(/\.$/, "") : null,
    apex,
  };
}

export function createVercelProvider(config: VercelConfig): DomainProvider {
  const doFetch = config.fetch ?? fetch;
  const project = encodeURIComponent(config.projectId);

  async function call(method: string, path: string, body?: unknown): Promise<Json> {
    const url = new URL(path, API);
    if (config.teamId) url.searchParams.set("teamId", config.teamId);
    const response = await doFetch(url, {
      method,
      headers: {
        authorization: `Bearer ${config.token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    let json: Json = {};
    try {
      json = text ? (JSON.parse(text) as Json) : {};
    } catch {
      json = {};
    }
    if (!response.ok) {
      const error = (json.error ?? {}) as Json;
      throw new VercelApiError(
        response.status,
        typeof error.code === "string" ? error.code : undefined,
        typeof error.message === "string" ? error.message : `Vercel answered ${response.status}`,
      );
    }
    return json;
  }

  const domainPath = (hostname: string) =>
    `/v9/projects/${project}/domains/${encodeURIComponent(hostname)}`;

  async function projectDomain(hostname: string): Promise<Json | null> {
    try {
      return await call("GET", domainPath(hostname));
    } catch (error) {
      if (error instanceof VercelApiError && error.status === 404) return null;
      throw error;
    }
  }

  async function readRecords(hostname: string, apex: string | null): Promise<DomainRecords> {
    const config = await call(
      "GET",
      `/v6/domains/${encodeURIComponent(hostname)}/config?projectIdOrName=${project}`,
    );
    return recordsOf(config, apex);
  }

  /** A failure the owner can't fix: logged, and a general message. */
  const unexpected = (what: string, hostname: string, error: unknown) => {
    logger.warn("vercel domain call failed", { what, hostname, err: error });
    return new DomainProviderError(
      "We couldn't reach the hosting provider just now. We'll try again shortly.",
      { cause: error },
    );
  };

  return {
    name: "vercel",

    async records(hostname) {
      try {
        return await readRecords(hostname, null);
      } catch (error) {
        throw unexpected("records", hostname, error);
      }
    },

    async attach(hostname) {
      try {
        const added = await call("POST", `/v10/projects/${project}/domains`, { name: hostname });
        return { challenges: added.verified === true ? [] : challengesOf(added) };
      } catch (error) {
        if (error instanceof VercelApiError && error.status === 409) {
          // Already on this project is fine; on another project it is not.
          const existing = await projectDomain(hostname).catch(() => null);
          if (existing) {
            return { challenges: existing.verified === true ? [] : challengesOf(existing) };
          }
          throw new DomainProviderError(
            "This domain is connected to another site on our hosting provider. Remove it there, then check again.",
            { cause: error },
          );
        }
        if (error instanceof VercelApiError && error.status === 403) {
          throw new DomainProviderError(
            "Our hosting provider can't use this domain because it belongs to another account there. Contact MakerZone support.",
            { cause: error },
          );
        }
        if (error instanceof VercelApiError && error.status === 400) {
          throw new DomainProviderError("Our hosting provider says this domain isn't valid.", {
            cause: error,
          });
        }
        throw unexpected("attach", hostname, error);
      }
    },

    async state(hostname): Promise<DomainState> {
      try {
        let domain = await projectDomain(hostname);
        if (!domain) {
          return {
            attached: false,
            verified: false,
            challenges: [],
            configured: false,
            records: null,
          };
        }
        if (domain.verified !== true) {
          // Ask Vercel to look at its challenge again; it refuses (400) until the record is there.
          domain = await call("POST", `${domainPath(hostname)}/verify`).catch(() => domain!);
        }
        const config = await call(
          "GET",
          `/v6/domains/${encodeURIComponent(hostname)}/config?projectIdOrName=${project}`,
        );
        const verified = domain.verified === true;
        return {
          attached: true,
          verified,
          challenges: verified ? [] : challengesOf(domain),
          configured: config.misconfigured === false,
          records: recordsOf(config, typeof domain.apexName === "string" ? domain.apexName : null),
        };
      } catch (error) {
        throw unexpected("state", hostname, error);
      }
    },

    async detach(hostname) {
      try {
        await call("DELETE", domainPath(hostname));
      } catch (error) {
        if (error instanceof VercelApiError && error.status === 404) return;
        throw unexpected("detach", hostname, error);
      }
    },
  };
}
