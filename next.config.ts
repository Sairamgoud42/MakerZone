import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

import { parseEnv, publicEnvSchema, validateEnv } from "./src/lib/env/schema";
import {
  baseSecurityHeaders,
  pageSecurityHeaders,
  type SecurityHeaderOptions,
} from "./src/lib/http/security-headers";

// Fail fast on `next dev` / `next build` if the environment is incomplete.
validateEnv(process.env);

const publicEnv = parseEnv(publicEnvSchema, process.env, "public");
const security: SecurityHeaderOptions = {
  supabaseUrl: publicEnv.NEXT_PUBLIC_SUPABASE_URL,
  sentryDsn: publicEnv.NEXT_PUBLIC_SENTRY_DSN,
  development: process.env.NODE_ENV === "development",
  // Vercel serves every deployment over https.
  secure: process.env.VERCEL === "1",
  captcha: Boolean(publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY),
  // Razorpay Checkout: the subscription page, and booking deposits paid into
  // a business's own account (Task 10.6) whether or not the platform bills
  // with Razorpay. Always on: a document keeps its CSP through client-side
  // navigation, so it can't be only the pages that pay.
  payments: true,
};

const nextConfig: NextConfig = {
  // Security headers (§26.1, src/lib/http/security-headers.ts): the CSP and
  // framing rules for pages; the rest for every response.
  async headers() {
    return [
      { source: "/:path*", headers: baseSecurityHeaders(security) },
      { source: "/:path((?!api/).*)", headers: pageSecurityHeaders(security) },
    ];
  },
  // No "X-Powered-By: Next.js": the framework is nobody's business (ZAP 10037).
  poweredByHeader: false,
  cacheComponents: true,
  partialPrefetching: true,
  // Development only: bottom left is where the sidebar's collapse button is.
  devIndicators: { position: "bottom-right" },
  // Loaded by Node at run time, not bundled (src/services/spreadsheets).
  serverExternalPackages: ["exceljs"],
  // Fonts the PDF adapter reads from disk (src/services/pdf), for each route that renders PDFs.
  outputFileTracingIncludes: {
    "/api/v1/invoices/*/pdf": ["./src/services/pdf/fonts/*.ttf"],
    "/api/v1/subscription/invoices/*/pdf": ["./src/services/pdf/fonts/*.ttf"],
    "/api/v1/reports/*/export": ["./src/services/pdf/fonts/*.ttf"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

// Build-time only: uploads source maps so Sentry shows original code. Without
// SENTRY_AUTH_TOKEN (local, CI) nothing is uploaded and no Sentry account is needed.
const uploadSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN);

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  widenClientFileUpload: uploadSourceMaps,
  sourcemaps: { disable: !uploadSourceMaps },
});
