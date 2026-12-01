import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    // `@/…` imports, from tsconfig.json.
    tsconfigPaths: true,
    alias: {
      // `server-only` throws outside React Server Components; Next.js swaps in
      // this empty file on the server, so tests do the same.
      "server-only": fromRoot("./node_modules/server-only/empty.js"),
    },
  },
  test: {
    // Placeholder values only: tests never read .env.local or reach the cloud project.
    env: {
      NODE_ENV: "test",
      LOG_LEVEL: "debug",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      SUPABASE_SECRET_KEY: "sb_secret_test",
    },
    restoreMocks: true,
    unstubEnvs: true,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts", "tests/unit/**/*.test.ts"],
        },
      },
      {
        // API + RLS against a real local Supabase (CI job "integration"). Skipped
        // unless MZ_INTEGRATION=1 and the local stack's URL and keys are set.
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          testTimeout: 30_000,
          hookTimeout: 120_000,
          env: {
            MZ_INTEGRATION: process.env.MZ_INTEGRATION ?? "",
            ...(process.env.MZ_INTEGRATION === "1" && {
              NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
              NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
                process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
              SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
            }),
          },
        },
      },
      {
        extends: true,
        test: {
          name: "components",
          environment: "jsdom",
          include: ["src/**/*.test.tsx"],
          setupFiles: ["./tests/setup/components.ts"],
        },
      },
    ],
  },
});
