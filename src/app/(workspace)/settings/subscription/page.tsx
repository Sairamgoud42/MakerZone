import type { Metadata } from "next";
import { AlertTriangle, CircleCheck, Clock, FileText } from "lucide-react";
import { Suspense } from "react";

import { UsageMeter, formatUsage } from "@/components/shared/usage-meter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/modules/core";
import { isModuleKey, moduleRegistry } from "@/modules/registry";
import type {
  ScheduledChange,
  SubscriptionDocumentRef,
  SubscriptionPayment,
  SubscriptionRefund,
} from "@/modules/subscriptions";
import { getOnlinePayments } from "@/modules/subscriptions/server";
import { effectiveSubscriptionStatus, type SubscriptionStatus } from "@/modules/tenants";
import {
  getSubscriptionOverview,
  listTrialPlans,
  type SubscriptionOverview,
} from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { CancelPlan, ResumePlan } from "./manage-plan";
import { PayForPlan, type PayablePlan } from "./pay-for-plan";

export const metadata: Metadata = { title: "Subscription" };

const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });
const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const DAY = 24 * 60 * 60 * 1000;

/** Whole days left until a date (0 once it has passed). Rendered per request. */
function daysUntil(iso: string): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / DAY));
}

const moduleName = (key: string) => (isModuleKey(key) ? moduleRegistry[key].name : key);
const fmt = (iso: string) => date.format(new Date(iso));

// The events written by the Super Admin subscription functions (Task 4.6), by
// payments (Task 9.2) and by the lifecycle (Task 9.3).
const EVENT_LABEL: Record<string, string> = {
  plan_assigned: "Plan changed",
  plan_changed: "Plan changed",
  status_changed: "Status changed",
  cancel_scheduled: "Cancelled at the period end",
  cancel_undone: "Cancellation undone",
  trial_extended: "Trial extended",
  comped: "Made complimentary",
  addon_added: "Add-on added",
  addon_removed: "Add-on removed",
  payment_received: "Payment received",
};
const eventLabel = (type: string) => EVENT_LABEL[type] ?? type.replace(/[._]/g, " ");

const METHOD_LABEL: Record<string, string> = {
  upi: "UPI",
  card: "Card",
  netbanking: "Netbanking",
  wallet: "Wallet",
  emandate: "Bank mandate",
  nach: "Bank mandate",
};
const methodLabel = (method: string | null) =>
  method ? (METHOD_LABEL[method] ?? method) : "Online";

function StatusLine({
  overview,
  status,
  provider,
  canPay,
  canManage,
  scheduledChange,
}: {
  overview: SubscriptionOverview;
  /** As access applies it (end dates passed count even before the job runs). */
  status: SubscriptionStatus | null;
  /** Who takes the payments: manual (by hand, nothing renews) or razorpay. */
  provider: string | null;
  /** This member can pay online below. */
  canPay: boolean;
  /** This member can cancel the plan or undo that. */
  canManage: boolean;
  /** An authorised change waiting for the period end. */
  scheduledChange: ScheduledChange | null;
}) {
  if (status === "trialing" && overview.trialEndsAt) {
    const days = daysUntil(overview.trialEndsAt);
    return (
      <p className="flex items-center gap-2 text-sm">
        <Clock aria-hidden className="size-4 text-muted-foreground" />
        Free trial: {days} day{days === 1 ? "" : "s"} left, until {fmt(overview.trialEndsAt)}.
      </p>
    );
  }
  if (status === "active") {
    const end = fmt(overview.currentPeriodEnd);
    return (
      <p className="flex items-center gap-2 text-sm">
        <CircleCheck aria-hidden className="size-4 text-emerald-600 dark:text-emerald-400" />
        Active.{" "}
        {overview.cancelAtPeriodEnd
          ? `Ends on ${end}.${
              provider === "manual"
                ? canManage
                  ? " Undo the cancellation to keep it."
                  : ""
                : canPay
                  ? " To keep it, choose a plan below: it starts then."
                  : ""
            }`
          : scheduledChange
            ? `Until ${end}. Then the ${scheduledChange.planName} plan, ${formatMoney(
                scheduledChange.total,
                scheduledChange.currency,
              )} a ${scheduledChange.billingCycle === "yearly" ? "year" : "month"} with GST.`
            : provider === "manual"
              ? `Paid until ${end}.`
              : `Renews on ${end}.`}
      </p>
    );
  }
  if (status === "past_due") {
    return (
      <p
        role="alert"
        className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400"
      >
        <AlertTriangle aria-hidden className="size-4" />
        Payment due. The renewal on {fmt(overview.currentPeriodEnd)} didn&apos;t go through, and
        Razorpay will try again.{" "}
        {canPay
          ? "If your card or UPI has changed, choose a plan below and pay again."
          : "Everything works meanwhile."}
      </p>
    );
  }
  const until =
    status === "grace" && overview.graceEndsAt
      ? ` until ${fmt(overview.graceEndsAt)}`
      : status === "read_only" && overview.readOnlyEndsAt
        ? ` until ${fmt(overview.readOnlyEndsAt)}`
        : "";
  return (
    <p role="alert" className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
      <AlertTriangle aria-hidden className="size-4" />
      {(status ?? overview.status).replace("_", " ")}
      {until}.{" "}
      {status === "read_only"
        ? "You can look things up, but not make changes until it is renewed."
        : canPay
          ? "Choose a plan below and pay to renew."
          : "Contact MakerZone support to renew."}
    </p>
  );
}

/**
 * A GST invoice or credit note (Task 9.5), opened as a PDF in a new tab. The
 * PDF is a Route Handler, so a plain link (not next/link).
 */
function DocumentLink({ doc, kind }: { doc: SubscriptionDocumentRef; kind: string }) {
  return (
    <a
      href={`/api/v1/subscription/invoices/${doc.id}/pdf`}
      target="_blank"
      rel="noopener"
      aria-label={`${kind} ${doc.number} (PDF)`}
      className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
    >
      <FileText aria-hidden className="size-3.5" />
      {doc.number}
    </a>
  );
}

const REFUND_STATUS: Record<SubscriptionRefund["status"], string> = {
  pending: "Being sent",
  processing: "Being sent",
  processed: "Sent: it reaches your account in 5 to 7 working days",
  failed: "Not sent yet: MakerZone support will be in touch",
};

function Refunds({ refunds }: { refunds: SubscriptionRefund[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-sm font-medium">Refunds</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {refunds.map((refund) => (
          <li key={refund.id}>
            {fmt(refund.processedAt ?? refund.createdAt)} ·{" "}
            <span className="tabular-nums">{formatMoney(refund.amount, refund.currency)}</span> for
            the unused days of the plan you upgraded from.{" "}
            <span className="text-muted-foreground">{REFUND_STATUS[refund.status]}.</span>
            {refund.creditNote && (
              <>
                {" "}
                Credit note <DocumentLink doc={refund.creditNote} kind="Credit note" />
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Payments({
  payments,
  refunds,
}: {
  payments: SubscriptionPayment[];
  refunds: SubscriptionRefund[];
}) {
  return (
    <section aria-labelledby="payments" className="flex flex-col gap-3">
      <h2 id="payments" className="font-heading text-lg font-semibold">
        Payments
      </h2>
      {payments.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Date
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Amount
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Method
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Paid until
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Invoice
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td className="px-4 py-3">{fmt(payment.paidAt)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatMoney(payment.amount, payment.currency)}
                  </td>
                  <td className="px-4 py-3">{methodLabel(payment.method)}</td>
                  <td className="px-4 py-3">{payment.paidUntil ? fmt(payment.paidUntil) : "—"}</td>
                  <td className="px-4 py-3">
                    {payment.invoice ? (
                      <DocumentLink doc={payment.invoice} kind="Invoice" />
                    ) : payment.amount > 0 ? (
                      <span className="text-muted-foreground">Being prepared</span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {refunds.length > 0 && <Refunds refunds={refunds} />}
      <p className="text-sm text-muted-foreground">
        Amounts include GST. Each payment has a GST tax invoice, and each refund a credit note,
        issued by MakerZone: keep them for your accounts.
      </p>
    </section>
  );
}

async function Subscription() {
  const ctx = await requireWorkspacePage("/settings/subscription");
  if (!ctx.permissions.has("business_admin.subscription.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the subscription of this business.
      </p>
    );
  }
  const [overview, plans, online] = await Promise.all([
    getSubscriptionOverview(ctx.client, ctx.tenant.id),
    listTrialPlans(ctx.client),
    getOnlinePayments(ctx.client, ctx.tenant.id),
  ]);
  if (!overview) {
    return <p className="text-sm text-muted-foreground">This business has no subscription.</p>;
  }
  const cycle = overview.billingCycle === "yearly" ? "year" : "month";
  const status = effectiveSubscriptionStatus({
    status: overview.status,
    planKey: overview.plan.key,
    trialEndsAt: overview.trialEndsAt,
    currentPeriodEnd: overview.currentPeriodEnd,
    graceEndsAt: overview.graceEndsAt,
    readOnlyEndsAt: overview.readOnlyEndsAt,
    cancelAtPeriodEnd: overview.cancelAtPeriodEnd,
  });

  // Paying online: owners (subscription.manage), when Razorpay is configured.
  // A business already paying through it changes plan the same way (Task 9.4).
  const payable: PayablePlan[] = plans
    .filter((plan) => plan.monthlyPrice !== null || plan.yearlyPrice !== null)
    .map((plan) => ({
      key: plan.key,
      name: plan.name,
      description: plan.description,
      monthlyPrice: plan.monthlyPrice,
      yearlyPrice: plan.yearlyPrice,
      modules: plan.modules.map(moduleName),
    }));
  const canManage = ctx.permissions.has("business_admin.subscription.manage");
  const canPay = online.enabled && canManage && payable.length > 0;
  // Cancelling: a paid plan, until the period ends. Undoing it: a plan paid by
  // hand (Razorpay can't renew a subscription told to stop: choose a plan instead).
  const canCancel = canManage && status === "active" && !overview.cancelAtPeriodEnd;
  const canResume =
    canManage && status === "active" && overview.cancelAtPeriodEnd && online.provider === "manual";
  const initialCycle = payable.some((p) =>
    overview.billingCycle === "yearly" ? p.yearlyPrice !== null : p.monthlyPrice !== null,
  )
    ? overview.billingCycle
    : "monthly";
  const initialPlan =
    payable.find((p) => p.key === overview.plan.key)?.key ?? payable[0]?.key ?? overview.plan.key;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 className="flex flex-wrap items-baseline gap-x-3">
              {overview.plan.name} plan
              <span className="text-base font-normal text-muted-foreground">
                {overview.price
                  ? `${rupees.format(overview.price.amount)} / ${cycle} + GST`
                  : overview.plan.isCustom
                    ? "Custom pricing"
                    : null}
              </span>
            </h2>
          </CardTitle>
          {overview.plan.description && (
            <CardDescription>{overview.plan.description}</CardDescription>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <StatusLine
            overview={overview}
            status={status}
            provider={online.provider}
            canPay={canPay}
            canManage={canManage}
            scheduledChange={online.scheduledChange}
          />
          {(canCancel || canResume) && (
            <div className="flex flex-wrap gap-2">
              {canCancel && (
                <CancelPlan
                  tenantId={ctx.tenant.id}
                  planName={overview.plan.name}
                  endsAt={overview.currentPeriodEnd}
                  scheduledPlanName={online.scheduledChange?.planName}
                />
              )}
              {canResume && <ResumePlan tenantId={ctx.tenant.id} />}
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <h3 className="text-sm font-medium">Included modules</h3>
            {overview.planModules.length === 0 ? (
              <p className="text-sm text-muted-foreground">The core features.</p>
            ) : (
              <ul className="flex flex-wrap gap-2 text-sm">
                {overview.planModules.map((key) => (
                  <li key={key} className="rounded-full border px-3 py-1">
                    {moduleName(key)}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {overview.addons.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <h3 className="text-sm font-medium">Add-ons</h3>
              <ul className="flex flex-col gap-1 text-sm">
                {overview.addons.map((addon) => (
                  <li key={`${addon.type}:${addon.key}`}>
                    {addon.type === "module"
                      ? moduleName(addon.key)
                      : `${addon.quantity} × extra ${addon.key.replace(/_/g, " ")}`}
                    {addon.unitAmount > 0 && (
                      <span className="text-muted-foreground">
                        {" "}
                        · {rupees.format(addon.unitAmount * addon.quantity)} / {cycle}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <section aria-labelledby="usage" className="flex flex-col gap-3">
        <h2 id="usage" className="font-heading text-lg font-semibold">
          Usage
        </h2>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  What
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Used
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {overview.limits.map((limit) => (
                <tr key={limit.metric}>
                  <td className="px-4 py-3 align-top">
                    {limit.name}
                    {limit.type === "period" && (
                      <span className="block text-xs text-muted-foreground">This month</span>
                    )}
                    {limit.overridden && (
                      <span className="block text-xs text-muted-foreground">
                        Custom limit for your business
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {limit.hard === null && limit.soft === null ? (
                      <span className="text-sm">
                        {formatUsage(limit.used, limit.unit)}{" "}
                        <span className="text-muted-foreground">· no limit</span>
                      </span>
                    ) : (
                      <UsageMeter
                        used={limit.used}
                        soft={limit.soft}
                        hard={limit.hard}
                        unit={limit.unit}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {canPay ? (
        <section aria-labelledby="plans" className="flex flex-col gap-3">
          <h2 id="plans" className="font-heading text-lg font-semibold">
            {online.payingOnline ? "Change plan" : "Choose a plan"}
          </h2>
          <PayForPlan
            tenantId={ctx.tenant.id}
            plans={payable}
            initialPlan={initialPlan}
            initialCycle={initialCycle}
            trialing={overview.status === "trialing"}
            currentPlanKey={overview.plan.key}
          />
        </section>
      ) : plans.length > 0 ? (
        <section aria-labelledby="plans" className="flex flex-col gap-3">
          <h2 id="plans" className="font-heading text-lg font-semibold">
            Plans
          </h2>
          <ul className="grid gap-3 md:grid-cols-3">
            {plans.map((plan) => {
              const current = plan.key === overview.plan.key;
              return (
                <li
                  key={plan.key}
                  className={`flex flex-col gap-2 rounded-lg border p-4 ${current ? "border-primary" : ""}`}
                  aria-current={current ? "true" : undefined}
                >
                  <span className="flex items-baseline justify-between gap-2 font-medium">
                    {plan.name}
                    {current && <span className="text-xs text-primary">Your plan</span>}
                  </span>
                  {plan.monthlyPrice !== null && (
                    <span className="text-sm tabular-nums">
                      {rupees.format(plan.monthlyPrice)}
                      <span className="text-muted-foreground"> / month + GST</span>
                    </span>
                  )}
                  {plan.description && (
                    <span className="text-sm text-muted-foreground">{plan.description}</span>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {plan.modules.map(moduleName).join(", ") || "Core features"}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="text-sm text-muted-foreground">
            {!online.enabled
              ? "To change your plan or add modules, contact MakerZone support. Paying online is coming soon."
              : !canManage
                ? "Only the business owner can choose and pay for a plan."
                : "To change your plan or add modules, contact MakerZone support."}
          </p>
        </section>
      ) : null}

      {(online.payments.length > 0 || online.refunds.length > 0) && (
        <Payments payments={online.payments} refunds={online.refunds} />
      )}

      {overview.events.length > 0 && (
        <section aria-labelledby="history" className="flex flex-col gap-2">
          <h2 id="history" className="font-heading text-lg font-semibold">
            Recent changes
          </h2>
          <ul className="flex flex-col gap-1 text-sm">
            {overview.events.map((event) => (
              <li key={`${event.type}:${event.at}`} className="flex gap-3">
                <span className="w-32 shrink-0 text-muted-foreground">{fmt(event.at)}</span>
                <span>
                  {eventLabel(event.type)}
                  {event.from && event.to && event.from !== event.to && (
                    <span className="text-muted-foreground">
                      {" "}
                      ({event.from.replace("_", " ")} → {event.to.replace("_", " ")})
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export default function SubscriptionPage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Subscription</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Subscription />
      </Suspense>
    </div>
  );
}
