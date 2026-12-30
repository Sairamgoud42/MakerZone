"use client";

/**
 * Choosing a plan and paying for it online (§16.3, Tasks 9.2 and 9.4). The
 * price, and how the change would happen, come from the server
 * (GET /api/v1/subscription/quote): pay now, upgrade now (the unused days
 * come back), change when the paid period ends, or nothing (the plan the
 * business is on, or one it has outgrown). The button starts a checkout
 * (POST /api/v1/subscription/checkout) and opens Razorpay Checkout on it.
 * After the payment, the page asks the server to check Razorpay's response
 * (…/checkout/verify) until Razorpay's webhook has activated the plan (or
 * the change is scheduled), then reloads the page's data. The page never
 * activates anything itself.
 */
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { formatUsage } from "@/components/shared/usage-meter";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { apiFetch, isApiError } from "@/lib/query";
import { formatMoney } from "@/modules/core";
import type { BillingCycle } from "@/modules/saas";
import type { Checkout, CheckoutQuote, CheckoutVerified, OverLimit } from "@/modules/subscriptions";

import { loadRazorpay, type RazorpaySuccess } from "./razorpay";

export interface PayablePlan {
  key: string;
  name: string;
  description: string | null;
  monthlyPrice: number | null;
  yearlyPrice: number | null;
  /** Module names, for the card. */
  modules: string[];
}

type Phase =
  | { kind: "idle" }
  | { kind: "opening" }
  | { kind: "paying" }
  | { kind: "confirming" }
  | { kind: "done"; planName: string }
  /** A change from the end of the period paid for: authorised, nothing charged yet. */
  | { kind: "scheduled"; planName: string; startsAt: string | null }
  | { kind: "received" }
  | { kind: "failed"; message: string }
  | { kind: "error"; message: string };

/** How often, and how many times, the page asks whether the webhook has arrived. */
const CONFIRM_ATTEMPTS = 10;

const PER: Record<BillingCycle, string> = { monthly: "month", yearly: "year" };
const DATE = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function PayForPlan({
  tenantId,
  plans,
  initialPlan,
  initialCycle,
  trialing,
  currentPlanKey,
  confirmEveryMs = 3000,
}: {
  tenantId: string;
  plans: PayablePlan[];
  initialPlan: string;
  initialCycle: BillingCycle;
  /** Paying now ends the free trial: the page says so. */
  trialing: boolean;
  /** The plan the business is on, marked on its card. */
  currentPlanKey?: string;
  /** Between checks that the payment has been applied (tests pass 0). */
  confirmEveryMs?: number;
}) {
  const router = useRouter();
  const headers = { "x-tenant-id": tenantId };
  const [planKey, setPlanKey] = useState(initialPlan);
  const [cycle, setCycle] = useState<BillingCycle>(initialCycle);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });

  const quote = useQuery({
    queryKey: ["subscription-quote", tenantId, planKey, cycle],
    queryFn: () =>
      apiFetch<CheckoutQuote>(
        `/api/v1/subscription/quote?${new URLSearchParams({ plan: planKey, cycle })}`,
        { headers },
      ),
  });

  const busy = phase.kind === "opening" || phase.kind === "paying" || phase.kind === "confirming";
  const finished = phase.kind === "done" || phase.kind === "scheduled" || phase.kind === "received";

  async function confirm(checkout: Checkout, response: RazorpaySuccess) {
    setPhase({ kind: "confirming" });
    for (let attempt = 1; attempt <= CONFIRM_ATTEMPTS; attempt++) {
      let result: CheckoutVerified;
      try {
        result = await apiFetch<CheckoutVerified>("/api/v1/subscription/checkout/verify", {
          method: "POST",
          headers,
          json: {
            // Ours, not the one in the response: the signature is checked against it.
            subscriptionId: checkout.subscriptionId,
            paymentId: response.razorpay_payment_id,
            signature: response.razorpay_signature,
          },
        });
      } catch (error) {
        setPhase({
          kind: "error",
          message: `${isApiError(error) ? error.message : "We couldn't confirm the payment."} If you were charged, your plan updates within a few minutes: reload this page then.`,
        });
        return;
      }
      if (result.status === "paid") {
        setPhase({ kind: "done", planName: checkout.planName });
        router.refresh();
        return;
      }
      if (result.status === "scheduled") {
        setPhase({ kind: "scheduled", planName: checkout.planName, startsAt: checkout.startsAt });
        router.refresh();
        return;
      }
      if (attempt < CONFIRM_ATTEMPTS) await wait(confirmEveryMs);
    }
    setPhase({ kind: "received" });
    router.refresh();
  }

  async function pay() {
    setPhase({ kind: "opening" });
    let checkout: Checkout;
    try {
      checkout = await apiFetch<Checkout>("/api/v1/subscription/checkout", {
        method: "POST",
        headers,
        json: { planKey, billingCycle: cycle },
      });
      await loadRazorpay();
    } catch (error) {
      setPhase({
        kind: "error",
        message: isApiError(error)
          ? error.message
          : "Razorpay Checkout couldn't be opened. Check your connection and try again.",
      });
      return;
    }

    const Razorpay = window.Razorpay;
    if (!Razorpay) {
      setPhase({ kind: "error", message: "Razorpay Checkout couldn't be opened." });
      return;
    }
    const razorpay = new Razorpay({
      key: checkout.keyId,
      subscription_id: checkout.subscriptionId,
      name: "MakerZone",
      description:
        checkout.kind === "scheduled" && checkout.startsAt
          ? `${checkout.planName} plan, paid ${cycle}, from ${DATE.format(new Date(checkout.startsAt))}`
          : `${checkout.planName} plan, paid ${cycle}`,
      prefill: { name: checkout.prefill.name, email: checkout.prefill.email ?? undefined },
      notes: { change_id: checkout.changeId },
      handler: (response) => void confirm(checkout, response),
      modal: {
        ondismiss: () =>
          setPhase((current) => (current.kind === "paying" ? { kind: "idle" } : current)),
      },
    });
    // Checkout stays open after a failed attempt, so the owner can try another way.
    razorpay.on("payment.failed", (response) =>
      setPhase({
        kind: "failed",
        message: response.error?.description ?? "The payment didn't go through.",
      }),
    );
    setPhase({ kind: "paying" });
    razorpay.open();
  }

  const priceFor = (plan: PayablePlan) =>
    cycle === "yearly" ? plan.yearlyPrice : plan.monthlyPrice;

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2" disabled={busy || finished}>
        <legend className="mb-2 text-sm font-medium">Billing</legend>
        <div className="flex gap-2">
          {(["monthly", "yearly"] as const).map((value) => (
            <label
              key={value}
              className="flex cursor-pointer items-center gap-2 rounded-lg border bg-card px-3 py-1.5 text-sm has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="billing-cycle"
                value={value}
                checked={cycle === value}
                onChange={() => setCycle(value)}
                className="accent-primary"
              />
              {value === "monthly" ? "Monthly" : "Yearly"}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={busy || finished}>
        <legend className="mb-2 text-sm font-medium">Plan</legend>
        <div className="grid gap-3 md:grid-cols-3">
          {plans.map((plan) => {
            const price = priceFor(plan);
            return (
              <label
                key={plan.key}
                className="flex cursor-pointer flex-col gap-2 rounded-xl border bg-card p-4 has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-60"
              >
                <span className="flex items-center gap-2 font-medium">
                  <input
                    type="radio"
                    name="plan"
                    value={plan.key}
                    checked={plan.key === planKey}
                    disabled={price === null}
                    onChange={() => setPlanKey(plan.key)}
                    className="accent-primary"
                  />
                  {plan.name}
                  {plan.key === currentPlanKey && (
                    <StatusBadge tone="brand" className="ml-auto">
                      Your plan
                    </StatusBadge>
                  )}
                </span>
                <span className="text-sm tabular-nums">
                  {price === null ? (
                    <span className="text-muted-foreground">Not offered {cycle}</span>
                  ) : (
                    <>
                      {formatMoney(price)}
                      <span className="text-muted-foreground"> / {PER[cycle]} + GST</span>
                    </>
                  )}
                </span>
                {plan.description && (
                  <span className="text-sm text-muted-foreground">{plan.description}</span>
                )}
                <span className="text-xs text-muted-foreground">
                  {plan.modules.join(", ") || "Core features"}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <section aria-label="Price" className="flex flex-col gap-3 rounded-xl border bg-card p-4">
        {quote.isPending ? (
          <p className="text-sm text-muted-foreground">Working out the price…</p>
        ) : quote.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {isApiError(quote.error) ? quote.error.message : "The price couldn't be worked out."}
          </p>
        ) : (
          <>
            <table className="w-full text-sm">
              <tbody>
                {quote.data.lines.map((line) => (
                  <tr key={`${line.type}:${line.key}`}>
                    <th scope="row" className="py-1 text-left font-normal">
                      {line.type === "plan" ? `${line.name} plan` : `${line.name} add-on`}
                    </th>
                    <td className="py-1 text-right tabular-nums">{formatMoney(line.amount)}</td>
                  </tr>
                ))}
                <tr>
                  <th scope="row" className="py-1 text-left font-normal text-muted-foreground">
                    GST ({quote.data.taxRate}%)
                  </th>
                  <td className="py-1 text-right text-muted-foreground tabular-nums">
                    {formatMoney(quote.data.taxAmount)}
                  </td>
                </tr>
                <tr className="border-t">
                  <th scope="row" className="pt-2 text-left font-medium">
                    Total per {PER[cycle]}
                  </th>
                  <td className="pt-2 text-right font-medium tabular-nums">
                    {formatMoney(quote.data.total)}
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="text-sm text-muted-foreground">
              {howItHappens(quote.data, PER[cycle])}
              {trialing &&
                quote.data.kind === "subscribe" &&
                " Paying now ends your free trial: your first paid period starts today."}
            </p>
            {quote.data.overLimits.length > 0 && (
              <OverLimits planName={quote.data.planName} overLimits={quote.data.overLimits} />
            )}
            {quote.data.kind !== "current" && quote.data.overLimits.length === 0 && (
              <div>
                <Button type="button" onClick={() => void pay()} disabled={busy || finished}>
                  {phase.kind === "opening" ? "Opening…" : actionLabel(quote.data)}
                </Button>
              </div>
            )}
          </>
        )}
        <PhaseMessage phase={phase} />
      </section>
    </div>
  );
}

const startsOn = (quote: CheckoutQuote) =>
  quote.startsAt ? DATE.format(new Date(quote.startsAt)) : "the end of your current period";

/** When the plan starts and what is charged, for the kind of change. */
function howItHappens(quote: CheckoutQuote, per: string): string {
  switch (quote.kind) {
    case "current":
      return "This is your plan.";
    case "upgrade":
      return (
        `Starts now: charged now, then every ${per} by Razorpay.` +
        (quote.creditEstimate > 0
          ? ` About ${formatMoney(quote.creditEstimate)} for the unused days of your current plan comes back to the account you paid from.`
          : "")
      );
    case "scheduled":
      return `Starts on ${startsOn(quote)}, when your current period ends: charged then, then every ${per}. You authorise the payment now with UPI, card or netbanking; nothing changes until then.`;
    default:
      return `Charged now, then every ${per} by Razorpay (UPI, card or netbanking).`;
  }
}

function actionLabel(quote: CheckoutQuote): string {
  const total = formatMoney(quote.total);
  if (quote.kind === "upgrade") return `Upgrade: pay ${total}`;
  if (quote.kind === "scheduled") return `Change on ${startsOn(quote)}`;
  return `Pay ${total}`;
}

/** What the business uses beyond the plan's limits: it can't be chosen until reduced. */
function OverLimits({ planName, overLimits }: { planName: string; overLimits: OverLimit[] }) {
  const amount = (o: OverLimit, n: number) =>
    formatUsage(n, o.metric === "storage_bytes" ? "bytes" : "count");
  return (
    <div role="alert" className="flex flex-col gap-1 text-sm text-destructive">
      <p>Your business uses more than the {planName} plan allows:</p>
      <ul className="list-disc pl-5">
        {overLimits.map((o) => (
          <li key={o.metric}>
            {o.name}: {amount(o, o.used)} (the plan allows {amount(o, o.limit)})
          </li>
        ))}
      </ul>
      <p>Reduce these to choose it. Nothing is deleted for you.</p>
    </div>
  );
}

function PhaseMessage({ phase }: { phase: Phase }) {
  switch (phase.kind) {
    case "idle":
    case "opening":
      return null;
    case "paying":
      return (
        <p role="status" className="text-sm">
          Complete the payment in the Razorpay window.
        </p>
      );
    case "confirming":
      return (
        <p role="status" className="text-sm">
          Payment received. Activating your plan…
        </p>
      );
    case "done":
      return (
        <p role="status" className="text-sm">
          Your {phase.planName} plan is active. Thank you!
        </p>
      );
    case "scheduled": {
      const when = phase.startsAt
        ? `on ${DATE.format(new Date(phase.startsAt))}`
        : "when your current period ends";
      return (
        <p role="status" className="text-sm">
          {`Done. Your ${phase.planName} plan starts ${when}, and is charged then. Nothing changes until then.`}
        </p>
      );
    }
    case "received":
      return (
        <p role="status" className="text-sm">
          Payment received. Your plan updates within a few minutes: reload this page then.
        </p>
      );
    case "failed":
      return (
        <p role="alert" className="text-sm text-destructive">
          The payment didn&apos;t go through: {phase.message} Try again, or use another method.
        </p>
      );
    case "error":
      return (
        <p role="alert" className="text-sm text-destructive">
          {phase.message}
        </p>
      );
  }
}
