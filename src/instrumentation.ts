// Runs once when a Next.js server instance starts (Node.js or edge runtime).
import * as Sentry from "@sentry/nextjs";

import { sentryOptions } from "@/lib/sentry/options";

export function register() {
  Sentry.init(sentryOptions());
}

// Errors from Server Components, Server Actions, proxy and route handlers that
// reach Next.js. Errors caught by route() are reported there instead.
export const onRequestError = Sentry.captureRequestError;
