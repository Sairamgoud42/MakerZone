/**
 * Sentry options shared by the browser, Node.js and edge runtimes.
 *
 * Sentry stays off until NEXT_PUBLIC_SENTRY_DSN is set, so local development
 * and CI send nothing. Personal data is not collected (requirements §26:
 * scrub PII; tenant_id only as an identifier tag).
 */
import { publicEnv } from "@/lib/env/public";

export function sentryOptions() {
  const environment = publicEnv.NEXT_PUBLIC_VERCEL_ENV;
  return {
    dsn: publicEnv.NEXT_PUBLIC_SENTRY_DSN,
    enabled: Boolean(publicEnv.NEXT_PUBLIC_SENTRY_DSN),
    environment,
    // 100% of traces outside production, 10% in production (Sentry's suggested start).
    tracesSampleRate: environment === "production" ? 0.1 : 1.0,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
    },
  };
}
