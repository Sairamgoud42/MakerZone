// GET /api/internal/subscriptions/lifecycle: the subscription lifecycle job
// (§16.2). Ends trials and cancelled periods, moves unpaid subscriptions
// through past due, grace, read-only and suspended, and sends the trial and
// renewal reminders. Then it asks the payment provider what webhooks were
// missed and applies them (Task 9.6: each provider subscription about once a
// day), and sends the provider what is still owed from plan changes (Task
// 9.4): renewals to stop and upgrade credits to refund. Last, the GST invoices
// and credit notes still owed (Task 9.5), and the usage alerts: owners told
// when the business reaches its plan's warning level or limit (Task 9.7).
// Call it hourly with "Authorization: Bearer $CRON_SECRET"; running it
// more often or twice at once is harmless. Without CRON_SECRET it answers 404,
// except in development (manual runs).
//
// No Sentry Crons monitor: the free plan has one, used by the notification
// dispatch. A failed run is still a "request failed" issue in Sentry, and
// access stays right between runs (access.ts applies the same end dates).
import { AppError } from "@/lib/errors";
import { isCronRequest, route } from "@/lib/http";
import {
  checkUsageAlerts,
  issueSubscriptionInvoices,
  processPlanChanges,
  reconcileSubscriptions,
  runSubscriptionLifecycle,
} from "@/modules/subscriptions/server";

export const GET = route(
  async (request) => {
    if (!isCronRequest(request)) throw new AppError("NOT_FOUND");
    const lifecycle = await runSubscriptionLifecycle();
    const reconciliation = await reconcileSubscriptions();
    const changes = await processPlanChanges();
    const invoices = await issueSubscriptionInvoices();
    // Last: after payments and plan changes that raise the limits.
    const usageAlerts = await checkUsageAlerts();
    return { ...lifecycle, reconciliation, ...changes, invoices, usageAlerts };
  },
  { name: "/api/internal/subscriptions/lifecycle", quiet: true },
);
