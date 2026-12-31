/** Server-only API of the subscriptions module. Client code imports "@/modules/subscriptions". */
import "server-only";

export {
  TOTAL_COUNT,
  getCheckoutQuote,
  startCheckout,
  verifyCheckoutPayment,
} from "./services/checkout";
export {
  SUBSCRIPTION_EVENTS,
  applySubscriptionEvent,
  runSubscriptionLifecycle,
  subscriptionEventHandler,
  type AppliedEvent,
  type LifecycleRun,
  type SubscriptionEvent,
} from "./services/lifecycle";
export { getSubscriptionHistory, type HistoryQuery } from "./services/history";
export {
  getSubscriptionInvoice,
  issueSubscriptionInvoices,
  renderSubscriptionInvoicePdf,
  type InvoiceRun,
  type SubscriptionInvoice,
  type SubscriptionInvoicePdf,
} from "./services/invoices";
export { getOnlinePayments, onlinePaymentsEnabled } from "./services/online-payments";
export {
  cancelSubscription,
  confirmScheduledChange,
  processPlanChanges,
  processRefunds,
  resumeSubscription,
  subscriptionAuthenticatedHandler,
  type ConfirmedChange,
  type PlanChangesRun,
  type RefundRun,
} from "./services/plan-changes";
export { chargeName, ensureProviderPlan, type Charge } from "./services/provider-plans";
export { stopRenewal } from "./services/provider-subscriptions";
export {
  RECONCILE_LIMIT,
  reconcileSubscriptions,
  type ReconciliationRun,
} from "./services/reconciliation";
export {
  applySubscriptionPayment,
  subscriptionChargedHandler,
  type AppliedPayment,
} from "./services/subscription-payments";
export { checkUsageAlerts, type UsageAlertRun } from "./services/usage-alerts";
export {
  WEBHOOK_HANDLERS,
  handleWebhook,
  receiveRazorpayWebhook,
  type WebhookHandler,
  type WebhookOutcome,
} from "./services/webhooks";
