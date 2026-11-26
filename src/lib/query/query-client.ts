/**
 * TanStack Query client setup for the App Router (one client per server
 * request, one shared client in the browser), following TanStack's
 * "Advanced Server Rendering" guide.
 */
import { defaultShouldDehydrateQuery, isServer, QueryClient } from "@tanstack/react-query";

import { isApiError } from "./api-fetch";

const MAX_RETRIES = 2;

/** Retry network errors and 5xx; a 4xx answer will not change on retry. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isApiError(error) && error.status < 500) return false;
  return failureCount < MAX_RETRIES;
}

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Above 0 so data prefetched on the server is not refetched right after hydration.
        staleTime: 60 * 1000,
        retry: shouldRetry,
      },
      mutations: {
        // Writes are never retried automatically (idempotency keys come per endpoint).
        retry: false,
      },
      dehydrate: {
        // Also stream queries that are still pending when the server render finishes.
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) || query.state.status === "pending",
      },
    },
  });
}

let browserQueryClient: QueryClient | undefined;

/** A new client per server render; the same client for the whole browser session. */
export function getQueryClient(): QueryClient {
  if (isServer) return makeQueryClient();
  browserQueryClient ??= makeQueryClient();
  return browserQueryClient;
}
