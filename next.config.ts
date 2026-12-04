import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

import { validateEnv } from "./src/lib/env/schema";

// Fail fast on `next dev` / `next build` if the environment is incomplete.
validateEnv(process.env);

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Loaded by Node at run time, not bundled (src/services/spreadsheets).
  serverExternalPackages: ["exceljs"],
  // Fonts the PDF adapter reads from disk (src/services/pdf), for each route that renders PDFs.
  outputFileTracingIncludes: {
    "/api/v1/invoices/*/pdf": ["./src/services/pdf/fonts/*.ttf"],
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
