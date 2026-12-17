import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  checkUsageAlerts,
  issueSubscriptionInvoices,
  processPlanChanges,
  reconcileSubscriptions,
  runSubscriptionLifecycle,
} from "@/modules/subscriptions/server";

import { GET } from "./route";

const SECRET = "cron-secret-0123456789";
const env = vi.hoisted(() => ({
  CRON_SECRET: "cron-secret-0123456789" as string | undefined,
  NODE_ENV: "production",
  LOG_LEVEL: "error",
}));

vi.mock("@/lib/env/server", () => ({ serverEnv: env }));
vi.mock("@/modules/subscriptions/server", () => ({
  runSubscriptionLifecycle: vi.fn(),
  reconcileSubscriptions: vi.fn(),
  processPlanChanges: vi.fn(),
  issueSubscriptionInvoices: vi.fn(),
  checkUsageAlerts: vi.fn(),
}));

const call = (token?: string) =>
  GET(
    new Request("http://localhost/api/internal/subscriptions/lifecycle", {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
    undefined,
  );

const REFUNDS = { processed: 1, retrying: 0, failed: 0 };
const RECONCILIATION = { checked: 4, payments: 1, confirmed: 0, events: 0, failed: 0, more: false };
const INVOICES = { invoices: 2, creditNotes: 1, waiting: 0, sellerMissing: false };
const USAGE_ALERTS = { checked: 9, raised: 2, resolved: 1, notified: 1 };

beforeEach(() => {
  env.CRON_SECRET = SECRET;
  env.NODE_ENV = "production";
  vi.mocked(runSubscriptionLifecycle).mockReset().mockResolvedValue({ moved: 1, reminded: 2 });
  vi.mocked(reconcileSubscriptions).mockReset().mockResolvedValue(RECONCILIATION);
  vi.mocked(processPlanChanges).mockReset().mockResolvedValue({ stopped: 3, refunds: REFUNDS });
  vi.mocked(issueSubscriptionInvoices).mockReset().mockResolvedValue(INVOICES);
  vi.mocked(checkUsageAlerts).mockReset().mockResolvedValue(USAGE_ALERTS);
});

describe("GET /api/internal/subscriptions/lifecycle", () => {
  it("answers 404 without the cron secret", async () => {
    expect((await call()).status).toBe(404);
    expect((await call("guess-guess-guess-guess")).status).toBe(404);
    expect(runSubscriptionLifecycle).not.toHaveBeenCalled();
    expect(reconcileSubscriptions).not.toHaveBeenCalled();
    expect(processPlanChanges).not.toHaveBeenCalled();
    expect(issueSubscriptionInvoices).not.toHaveBeenCalled();
    expect(checkUsageAlerts).not.toHaveBeenCalled();
  });

  it("runs the lifecycle, the reconciliation, the plan changes, the invoices, then the usage alerts", async () => {
    const res = await call(SECRET);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      moved: 1,
      reminded: 2,
      reconciliation: RECONCILIATION,
      stopped: 3,
      refunds: REFUNDS,
      invoices: INVOICES,
      usageAlerts: USAGE_ALERTS,
    });
    expect(runSubscriptionLifecycle).toHaveBeenCalledOnce();
    expect(processPlanChanges).toHaveBeenCalledOnce();
    const order = (fn: unknown) => vi.mocked(fn as () => void).mock.invocationCallOrder[0] ?? 0;
    // The database's own steps don't wait for the provider.
    expect(order(reconcileSubscriptions)).toBeGreaterThan(order(runSubscriptionLifecycle));
    // Missed payments recorded first, so their invoices and refunds go out in this run.
    expect(order(processPlanChanges)).toBeGreaterThan(order(reconcileSubscriptions));
    // After the refunds, so a refund sent in this run gets its credit note.
    expect(vi.mocked(issueSubscriptionInvoices).mock.invocationCallOrder[0]).toBeGreaterThan(
      vi.mocked(processPlanChanges).mock.invocationCallOrder[0],
    );
    // Last, so limits raised by a payment or plan change in this run resolve alerts.
    expect(order(checkUsageAlerts)).toBeGreaterThan(order(issueSubscriptionInvoices));
  });

  it("without a cron secret, only runs in development", async () => {
    env.CRON_SECRET = undefined;
    expect((await call()).status).toBe(404);

    env.NODE_ENV = "development";
    expect((await call()).status).toBe(200);
  });
});
