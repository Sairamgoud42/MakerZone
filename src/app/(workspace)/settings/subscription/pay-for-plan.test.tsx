/**
 * Choosing a plan and paying for it (Task 9.2) in a browser-like DOM. The API
 * and Razorpay Checkout are stand-ins; the component is real.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "@/lib/query";
import type { Checkout, CheckoutQuote } from "@/modules/subscriptions";

import { PayForPlan, type PayablePlan } from "./pay-for-plan";
import type { RazorpayFailure, RazorpayOptions, RazorpaySuccess } from "./razorpay";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const fetchMock = vi.mocked(apiFetch);

const PLANS: PayablePlan[] = [
  {
    key: "starter",
    name: "Starter",
    description: "Getting going.",
    monthlyPrice: 499,
    yearlyPrice: 4990,
    modules: [],
  },
  {
    key: "growth",
    name: "Growth",
    description: null,
    monthlyPrice: 999,
    yearlyPrice: 9990,
    modules: ["CRM"],
  },
];

const quote = (plan: string, cycle: "monthly" | "yearly"): CheckoutQuote => {
  const base =
    { starter: 499, growth: 999 }[plan as "starter" | "growth"] * (cycle === "yearly" ? 10 : 1);
  const subtotal = base + 199;
  const taxAmount = Math.round(subtotal * 18) / 100;
  return {
    planKey: plan,
    planName: plan === "growth" ? "Growth" : "Starter",
    billingCycle: cycle,
    currency: "INR",
    lines: [
      { type: "plan", key: plan, name: plan === "growth" ? "Growth" : "Starter", amount: base },
      { type: "module", key: "inventory", name: "Inventory", amount: 199 },
    ],
    subtotal,
    taxRate: 18,
    taxAmount,
    total: subtotal + taxAmount,
    kind: "subscribe",
    startsAt: null,
    creditEstimate: 0,
    overLimits: [],
  };
};

const CHECKOUT: Checkout = {
  ...quote("growth", "monthly"),
  kind: "subscribe",
  changeId: "chg-1",
  keyId: "rzp_test_abc",
  subscriptionId: "sub_OURS",
  prefill: { name: "Glow Salon", email: "owner@example.com" },
};

/** Razorpay Checkout: remembers what it was opened with and lets the test answer. */
let opened: RazorpayOptions | undefined;
let onFailed: ((response: RazorpayFailure) => void) | undefined;
const open = vi.fn();

/** How choosing each plan would happen (Task 9.4); by default, paying now. */
let terms: Record<string, Partial<CheckoutQuote>> = {};

/** The API: quotes by query string, checkout and verify by path. */
let verifyAnswers: ({ status: "pending" | "paid" | "scheduled" } | Error)[] = [];
let checkoutAnswer: Checkout = CHECKOUT;
function api(input: string | URL, init?: { method?: string; json?: unknown }) {
  const url = new URL(String(input), "http://app.test");
  if (url.pathname === "/api/v1/subscription/quote") {
    const plan = url.searchParams.get("plan")!;
    return Promise.resolve({
      ...quote(plan, url.searchParams.get("cycle") as "monthly" | "yearly"),
      ...terms[plan],
    });
  }
  if (url.pathname === "/api/v1/subscription/checkout" && init?.method === "POST") {
    return Promise.resolve(checkoutAnswer);
  }
  if (url.pathname === "/api/v1/subscription/checkout/verify") {
    const answer = verifyAnswers.shift() ?? { status: "paid" };
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  }
  return Promise.reject(new Error(`unexpected ${url.pathname}`));
}

const renderPay = (props: Partial<Parameters<typeof PayForPlan>[0]> = {}) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PayForPlan
        tenantId="t-1"
        plans={PLANS}
        initialPlan="starter"
        initialCycle="monthly"
        trialing
        confirmEveryMs={0}
        {...props}
      />
    </QueryClientProvider>,
  );

const SUCCESS: RazorpaySuccess = {
  razorpay_payment_id: "pay_1",
  razorpay_subscription_id: "sub_FROM_CHECKOUT",
  razorpay_signature: "f".repeat(64),
};

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(api as never);
  refresh.mockReset();
  open.mockReset();
  opened = undefined;
  onFailed = undefined;
  verifyAnswers = [];
  checkoutAnswer = CHECKOUT;
  terms = {};
  window.Razorpay = vi.fn(function (this: unknown, options: RazorpayOptions) {
    opened = options;
    return {
      open,
      on: (_event: string, callback: (response: RazorpayFailure) => void) => {
        onFailed = callback;
      },
    };
  }) as unknown as typeof window.Razorpay;
});

afterEach(() => {
  delete window.Razorpay;
});

describe("PayForPlan", () => {
  it("shows the server's price for the chosen plan and cycle, GST included", async () => {
    renderPay();
    await screen.findByText("Starter plan");
    expect(screen.getByText("Inventory add-on")).toBeTruthy();
    expect(screen.getByText("GST (18%)")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay ₹823.64" })).toBeTruthy();
    expect(screen.getByText(/Paying now ends your free trial/)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: /^Growth/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Yearly" }));
    expect(await screen.findByRole("button", { name: "Pay ₹12,023.02" })).toBeTruthy();
    expect(screen.getByText("Total per year")).toBeTruthy();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/v1/subscription/quote?plan=growth&cycle=yearly",
      { headers: { "x-tenant-id": "t-1" } },
    );
  });

  it("opens Razorpay Checkout on the subscription the server made", async () => {
    renderPay({ initialPlan: "growth" });
    fireEvent.click(await screen.findByRole("button", { name: /^Pay/ }));

    await waitFor(() => expect(open).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/subscription/checkout", {
      method: "POST",
      headers: { "x-tenant-id": "t-1" },
      json: { planKey: "growth", billingCycle: "monthly" },
    });
    expect(opened).toMatchObject({
      key: "rzp_test_abc",
      subscription_id: "sub_OURS",
      name: "MakerZone",
      prefill: { name: "Glow Salon", email: "owner@example.com" },
      notes: { change_id: "chg-1" },
    });
    expect(screen.getByRole("status").textContent).toContain("Complete the payment");
    expect((screen.getByRole("button", { name: /^Pay/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("confirms the payment with our subscription id, waits for the webhook, then reloads", async () => {
    verifyAnswers = [{ status: "pending" }, { status: "paid" }];
    renderPay({ initialPlan: "growth" });
    fireEvent.click(await screen.findByRole("button", { name: /^Pay/ }));
    await waitFor(() => expect(open).toHaveBeenCalled());

    opened!.handler(SUCCESS);
    expect(await screen.findByText("Your Growth plan is active. Thank you!")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/subscription/checkout/verify", {
      method: "POST",
      headers: { "x-tenant-id": "t-1" },
      json: { subscriptionId: "sub_OURS", paymentId: "pay_1", signature: "f".repeat(64) },
    });
    expect(
      fetchMock.mock.calls.filter(([url]) => url === "/api/v1/subscription/checkout/verify"),
    ).toHaveLength(2);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("says when a scheduled change starts, once its payment is authorised", async () => {
    checkoutAnswer = {
      ...CHECKOUT,
      planName: "Starter",
      kind: "scheduled",
      startsAt: "2027-01-16T06:00:00Z",
    };
    verifyAnswers = [{ status: "scheduled" }];
    renderPay({ trialing: false });
    fireEvent.click(await screen.findByRole("button", { name: /^Pay/ }));
    await waitFor(() => expect(open).toHaveBeenCalled());

    opened!.handler(SUCCESS);
    // The date's punctuation depends on the ICU version ("16 Jan 2027", "16-Jan-2027").
    expect(
      await screen.findByText(
        /^Done\. Your Starter plan starts on 16.Jan.2027, and is charged then\. Nothing changes until then\.$/,
      ),
    ).toBeTruthy();
    expect(
      fetchMock.mock.calls.filter(([url]) => url === "/api/v1/subscription/checkout/verify"),
    ).toHaveLength(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("says the payment was received when the webhook is slow", async () => {
    verifyAnswers = Array.from({ length: 10 }, () => ({ status: "pending" as const }));
    renderPay();
    fireEvent.click(await screen.findByRole("button", { name: /^Pay/ }));
    await waitFor(() => expect(open).toHaveBeenCalled());

    opened!.handler(SUCCESS);
    expect(await screen.findByText(/Your plan updates within a few minutes/)).toBeTruthy();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("lets the owner try again after closing Checkout or a failed payment", async () => {
    renderPay();
    fireEvent.click(await screen.findByRole("button", { name: /^Pay/ }));
    await waitFor(() => expect(open).toHaveBeenCalled());

    onFailed!({ error: { description: "Your bank declined the payment." } });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Your bank declined the payment.",
    );
    opened!.modal!.ondismiss!();
    expect((screen.getByRole("button", { name: /^Pay/ }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("shows why the checkout couldn't start", async () => {
    fetchMock.mockImplementation(((input: string, init?: { method?: string }) =>
      input === "/api/v1/subscription/checkout" && init?.method === "POST"
        ? Promise.reject(
            new ApiError(404, {
              code: "FEATURE_DISABLED",
              message: "Paying online isn't set up yet. Contact support to change your plan.",
            }),
          )
        : api(input, init)) as never);
    renderPay();
    fireEvent.click(await screen.findByRole("button", { name: /^Pay/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Paying online isn't set up yet. Contact support to change your plan.",
    );
    expect(open).not.toHaveBeenCalled();
  });

  it("says when a plan has no price for the cycle", async () => {
    renderPay({
      plans: [PLANS[0]!, { ...PLANS[1]!, yearlyPrice: null }],
      initialCycle: "yearly",
    });
    expect((screen.getByRole("radio", { name: /^Growth/ }) as HTMLInputElement).disabled).toBe(
      true,
    );
    expect(screen.getByText("Not offered yearly")).toBeTruthy();
  });

  describe("changing the plan of a business that pays online (Task 9.4)", () => {
    it("marks the plan the business is on, and offers nothing to buy for it", async () => {
      terms = { growth: { kind: "current" } };
      renderPay({ initialPlan: "growth", currentPlanKey: "growth", trialing: false });
      expect(await screen.findByText("This is your plan.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Pay|Upgrade|Change on/ })).toBeNull();
      expect(
        screen.getByRole("radio", { name: /^Growth/ }).closest("label")?.textContent,
      ).toContain("Your plan");
    });

    it("upgrades now, saying about how much comes back", async () => {
      terms = { growth: { kind: "upgrade", creditEstimate: 312.5 } };
      renderPay({ initialPlan: "growth", currentPlanKey: "starter", trialing: true });
      expect(await screen.findByRole("button", { name: "Upgrade: pay ₹1,413.64" })).toBeTruthy();
      expect(
        screen.getByText(/About ₹312\.50 for the unused days of your current plan/),
      ).toBeTruthy();
      // Not a trial ending: the trial note is for paying from a trial only.
      expect(screen.queryByText(/ends your free trial/)).toBeNull();
    });

    it("schedules a change for the end of the paid period", async () => {
      terms = { starter: { kind: "scheduled", startsAt: "2027-01-16T06:00:00Z" } };
      renderPay({ initialPlan: "starter", currentPlanKey: "growth", trialing: false });
      expect(await screen.findByRole("button", { name: /^Change on 16.Jan.2027$/ })).toBeTruthy();
      expect(screen.getByText(/You authorise the payment now/)).toBeTruthy();
    });

    it("says which counts are over the plan's limits, and offers nothing to buy", async () => {
      terms = {
        starter: {
          overLimits: [
            { metric: "branches", name: "Branches", used: 2, limit: 1 },
            { metric: "storage_bytes", name: "File storage", used: 2147483648, limit: 1073741824 },
          ],
        },
      };
      renderPay({ initialPlan: "starter", trialing: false });
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Your business uses more than the Starter plan allows");
      expect(alert.textContent).toContain("Branches: 2 (the plan allows 1)");
      expect(alert.textContent).toContain("File storage: 2 GB (the plan allows 1 GB)");
      expect(screen.queryByRole("button", { name: /^Pay/ })).toBeNull();
    });
  });
});
