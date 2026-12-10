// Runs once when a Next.js server instance starts (Node.js or edge runtime).
import * as Sentry from "@sentry/nextjs";

import { sentryOptions } from "@/lib/sentry/options";

export function register() {
  Sentry.init(sentryOptions());
}

// Errors from Server Components, Server Actions, proxy and route handlers that
// reach Next.js. Errors caught by route() or runAction() never get here: their
// error log line reports them (src/lib/logger).
export const onRequestError = Sentry.captureRequestError;
