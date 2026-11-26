// Runs in the browser before the app starts.
import * as Sentry from "@sentry/nextjs";

import { sentryOptions } from "@/lib/sentry/options";

// No Session Replay: screens show customer data (names, phones, invoices).
Sentry.init(sentryOptions());

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
