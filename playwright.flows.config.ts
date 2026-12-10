import { defineConfig, devices } from "@playwright/test";

// Port 3000: the local Supabase Auth's site_url and redirect allow-list
// (supabase/config.jsonc), so email links come back to this server.
const PORT = 3000;
const baseURL = `http://localhost:${PORT}`;
const isCI = Boolean(process.env.CI);

/**
 * Critical flows (tests/flows, requirements §22 "E2E"): real sign-up, booking,
 * billing and reports against a local Supabase stack. The CI job "E2E critical
 * flows" starts the stack and builds the app against it. Without one (no
 * Docker), these can't run: use `pnpm test:e2e` for the smoke tests.
 *
 * One journey per test, steps in order, so a single worker and no parallelism.
 */
export default defineConfig({
  testDir: "./tests/flows",
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCI,
  // One retry only: each attempt signs up a new account, and Auth limits emails per hour.
  retries: isCI ? 1 : 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: isCI
    ? [["github"], ["html", { open: "never", outputFolder: "playwright-report-flows" }]]
    : [["list"]],
  outputDir: "test-results-flows",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    // The journey; it leaves its details in .flows-state.json.
    { name: "journey", testMatch: "business-day.spec.ts", use: { ...devices["Desktop Chrome"] } },
    // Only after the restore drill has replaced the database with a restored copy.
    { name: "restored", testMatch: "after-restore.spec.ts", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: isCI ? `pnpm start --port ${PORT}` : `pnpm dev --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: !isCI,
    timeout: 120_000,
  },
});
