import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const getCollectionAccount = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
vi.mock("@/services/payments", async (original) => ({
  ...(await original<typeof import("@/services/payments")>()),
  getCollectionAccount,
}));

import {
  PaymentProviderError,
  type CollectionAccount,
  type ProviderPayment,
  type ProviderRefund,
} from "@/services/payments";

import {
  depositCheckout,
  refundEndedBooking,
  runDepositSweep,
  settleDeposit,
  type DepositJson,
} from "./deposits";

const T = "t-1";
const NOW = new Date("2030-01-07T10:00:00Z");
const CREDENTIALS = { provider: "razorpay", key_id: "rzp_test_glow01", key_secret: "secret-1" };
const DEPOSIT: DepositJson = {
  id: "dep-1",
  amount: "200.00",
  currency: "INR",
  status: "pending",
  expires_at: "2030-01-07T10:15:00Z",
  order_id: null,
};
const BOOKING = { businessName: "Glow Salon", serviceName: "Haircut" };

const payment = (id: string, status = "captured", at = 1): ProviderPayment => ({
  id,
  amountMinor: 20000,
  currency: "INR",
  status,
  method: "upi",
  invoiceId: null,
  orderId: "order_1",
  error: null,
  createdAt: new Date(Date.UTC(2030, 0, 7, 10, at)),
});
const refund = (id: string, status = "processed"): ProviderRefund => ({
  id,
  paymentId: "pay_x",
  amountMinor: 20000,
  status,
  notes: {},
});

function fakeAccount() {
  return {
    provider: "razorpay" as const,
    publicKey: "rzp_test_glow01",
    verifyKeys: vi.fn<CollectionAccount["verifyKeys"]>(),
    createOrder: vi.fn<CollectionAccount["createOrder"]>(),
    listOrderPayments: vi.fn<CollectionAccount["listOrderPayments"]>().mockResolvedValue([]),
    capturePayment: vi.fn<CollectionAccount["capturePayment"]>(),
    refund: vi.fn<CollectionAccount["refund"]>(),
    listRefunds: vi.fn<CollectionAccount["listRefunds"]>().mockResolvedValue([]),
  };
}
const order = (id: string) => ({ id, amountMinor: 20000, currency: "INR", status: "created" });

/** Answers rpc calls by function name. */
function answer(by: Record<string, (args: Record<string, unknown>) => unknown>) {
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    const handler = by[name];
    if (!handler) throw new Error(`unexpected rpc ${name}`);
    return { data: handler(args), error: null };
  });
}
const calls = (name: string) => rpc.mock.calls.filter(([n]) => n === name).map(([, args]) => args);

let account: ReturnType<typeof fakeAccount>;

beforeEach(() => {
  rpc.mockReset();
  account = fakeAccount();
  getCollectionAccount.mockReset().mockReturnValue(account);
});

describe("depositCheckout", () => {
  it("makes the order once, then gives what Checkout opens with", async () => {
    account.createOrder.mockResolvedValue({
      id: "order_1",
      amountMinor: 20000,
      currency: "INR",
      status: "created",
    });
    answer({ payment_account_credentials: () => CREDENTIALS, set_deposit_order: () => "order_1" });

    await expect(depositCheckout(T, DEPOSIT, BOOKING, NOW)).resolves.toEqual({
      keyId: "rzp_test_glow01",
      orderId: "order_1",
      amountMinor: 20000,
      currency: "INR",
      businessName: "Glow Salon",
      description: "Deposit for Haircut",
      timeoutSeconds: 840,
    });
    expect(getCollectionAccount).toHaveBeenCalledWith({
      keyId: "rzp_test_glow01",
      keySecret: "secret-1",
    });
    expect(account.createOrder).toHaveBeenCalledWith({
      amountMinor: 20000,
      currency: "INR",
      receipt: "dep-1",
      notes: { deposit_id: "dep-1" },
    });
    expect(calls("set_deposit_order")).toEqual([{ p_deposit_id: "dep-1", p_order_id: "order_1" }]);
  });

  it("keeps the order already made (the first one saved wins)", async () => {
    answer({ payment_account_credentials: () => CREDENTIALS });
    const checkout = await depositCheckout(T, { ...DEPOSIT, order_id: "order_0" }, BOOKING, NOW);
    expect(checkout?.orderId).toBe("order_0");
    expect(account.createOrder).not.toHaveBeenCalled();

    account.createOrder.mockResolvedValue(order("order_2"));
    answer({ payment_account_credentials: () => CREDENTIALS, set_deposit_order: () => "order_0" });
    expect((await depositCheckout(T, DEPOSIT, BOOKING, NOW))?.orderId).toBe("order_0");
  });

  it("is null when not pending, too late to pay, or expired meanwhile", async () => {
    await expect(
      depositCheckout(T, { ...DEPOSIT, status: "paid" }, BOOKING, NOW),
    ).resolves.toBeNull();
    const late = new Date("2030-01-07T10:13:45Z");
    await expect(depositCheckout(T, DEPOSIT, BOOKING, late)).resolves.toBeNull();
    expect(rpc).not.toHaveBeenCalled();

    account.createOrder.mockResolvedValue(order("order_1"));
    answer({ payment_account_credentials: () => CREDENTIALS, set_deposit_order: () => null });
    await expect(depositCheckout(T, DEPOSIT, BOOKING, NOW)).resolves.toBeNull();
  });

  it("releases the hold and says so when the order can't be made", async () => {
    account.createOrder.mockRejectedValue(
      new PaymentProviderError("razorpay", 401, { description: "Authentication failed" }),
    );
    answer({ payment_account_credentials: () => CREDENTIALS, release_deposit: () => null });
    await expect(depositCheckout(T, DEPOSIT, BOOKING, NOW)).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringContaining("Online payment isn't available"),
    });
    expect(calls("release_deposit")).toEqual([{ p_deposit_id: "dep-1" }]);
  });

  it("releases the hold without an account; with an order made, leaves it to pay", async () => {
    answer({ payment_account_credentials: () => null, release_deposit: () => null });
    await expect(depositCheckout(T, DEPOSIT, BOOKING, NOW)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(calls("release_deposit")).toHaveLength(1);

    rpc.mockReset();
    rpc.mockResolvedValue({ data: null, error: { code: "08006", message: "connection lost" } });
    await expect(
      depositCheckout(T, { ...DEPOSIT, order_id: "order_1" }, BOOKING, NOW),
    ).resolves.toBeNull();
    expect(calls("release_deposit")).toHaveLength(0);
  });
});

describe("settleDeposit", () => {
  const REF = { id: "dep-1", tenantId: T, orderId: "order_1", status: "pending" };

  it("records the order's captured payment", async () => {
    account.listOrderPayments.mockResolvedValue([payment("pay_1"), payment("pay_f", "failed")]);
    answer({ settle_deposit: () => "paid" });
    await expect(settleDeposit(REF, account)).resolves.toBe("paid");
    expect(calls("settle_deposit")).toEqual([
      {
        p_deposit_id: "dep-1",
        p_payment: { id: "pay_1", amount_minor: 20000, currency: "INR", method: "upi" },
      },
    ]);
  });

  it("captures an authorized payment first", async () => {
    account.listOrderPayments.mockResolvedValue([payment("pay_1", "authorized")]);
    account.capturePayment.mockResolvedValue(payment("pay_1", "captured"));
    answer({ settle_deposit: () => "paid" });
    await expect(settleDeposit(REF, account)).resolves.toBe("paid");
    expect(account.capturePayment).toHaveBeenCalledWith("pay_1", 20000, "INR");
  });

  it("refunds a second payment in full, once", async () => {
    account.listOrderPayments.mockResolvedValue([
      payment("pay_2", "captured", 2),
      payment("pay_1"),
    ]);
    account.refund.mockResolvedValue(refund("rfnd_2"));
    answer({
      settle_deposit: (args) =>
        (args.p_payment as { id: string } | null)?.id === "pay_1" ? "paid" : "duplicate",
      record_deposit_refund: () => null,
    });
    await expect(settleDeposit(REF, account)).resolves.toBe("paid");
    // Oldest first: the first payment is the deposit.
    expect(calls("settle_deposit").map((a) => (a.p_payment as { id: string }).id)).toEqual([
      "pay_1",
      "pay_2",
    ]);
    expect(account.refund).toHaveBeenCalledWith("pay_2", {
      notes: { deposit_id: "dep-1", reason: "duplicate" },
    });
    expect(calls("record_deposit_refund")).toEqual([
      { p_deposit_id: "dep-1", p_payment_id: "pay_2", p_refund_id: "rfnd_2" },
    ]);
  });

  it("reuses a refund already made, and records a refunded late payment", async () => {
    const ref = { ...REF, status: "expired" };
    account.listOrderPayments.mockResolvedValue([payment("pay_1", "refunded")]);
    account.listRefunds.mockResolvedValue([refund("rfnd_x", "failed"), refund("rfnd_1")]);
    answer({
      settle_deposit: (args) => (args.p_payment ? "late" : "refunded"),
      record_deposit_refund: () => null,
    });
    await expect(settleDeposit(ref, account)).resolves.toBe("refunded");
    expect(account.refund).not.toHaveBeenCalled();
    expect(calls("record_deposit_refund")).toEqual([
      { p_deposit_id: "dep-1", p_payment_id: "pay_1", p_refund_id: "rfnd_1" },
    ]);
  });

  it("ignores refunded payments of a paid deposit", async () => {
    account.listOrderPayments.mockResolvedValue([payment("pay_2", "refunded")]);
    answer({ settle_deposit: () => "paid" });
    await expect(settleDeposit({ ...REF, status: "paid" }, account)).resolves.toBe("paid");
    expect(calls("settle_deposit")).toEqual([{ p_deposit_id: "dep-1", p_payment: null }]);
  });

  it("only checks the time without a payment, an order or an account", async () => {
    answer({ settle_deposit: () => "expired" });
    await expect(settleDeposit(REF, account)).resolves.toBe("expired");
    await expect(settleDeposit({ ...REF, orderId: null }, account)).resolves.toBe("expired");
    await expect(settleDeposit(REF, null)).resolves.toBe("expired");
    expect(calls("settle_deposit")).toEqual([
      { p_deposit_id: "dep-1", p_payment: null },
      { p_deposit_id: "dep-1", p_payment: null },
      { p_deposit_id: "dep-1", p_payment: null },
    ]);
    expect(account.listOrderPayments).toHaveBeenCalledOnce();
  });
});

describe("runDepositSweep", () => {
  it("checks each deposit due, with one account per business, and counts what changed", async () => {
    const due = [
      { id: "d-1", tenant_id: T, order_id: "order_1", status: "pending" },
      { id: "d-2", tenant_id: T, order_id: null, status: "pending" },
      { id: "d-3", tenant_id: "t-2", order_id: "order_3", status: "pending" },
      { id: "d-4", tenant_id: T, order_id: "order_4", status: "expired" },
    ];
    account.listOrderPayments.mockImplementation(async (order: string) =>
      order === "order_1" ? [payment("pay_1")] : [],
    );
    answer({
      deposits_to_check: () => due,
      deposit_refunds_due: () => [],
      payment_account_credentials: () => CREDENTIALS,
      settle_deposit: (args) =>
        args.p_payment ? "paid" : args.p_deposit_id === "d-4" ? "expired" : "expired",
    });
    await expect(runDepositSweep(50)).resolves.toEqual({
      checked: 4,
      paid: 1,
      expired: 2,
      refunded: 0,
      failed: 0,
    });
    expect(calls("deposits_to_check")).toEqual([{ p_limit: 50 }]);
    expect(calls("deposit_refunds_due")).toEqual([{ p_limit: 50 }]);
    expect(calls("payment_account_credentials")).toEqual([
      { p_tenant_id: T },
      { p_tenant_id: "t-2" },
    ]);
  });

  it("leaves a failure to the next run", async () => {
    account.listOrderPayments.mockRejectedValue(
      new PaymentProviderError("razorpay", 503, { description: "unavailable" }),
    );
    answer({
      deposits_to_check: () => [
        { id: "d-1", tenant_id: T, order_id: "order_1", status: "pending" },
      ],
      deposit_refunds_due: () => [],
      payment_account_credentials: () => CREDENTIALS,
    });
    await expect(runDepositSweep()).resolves.toMatchObject({ checked: 1, failed: 1 });
  });

  it("makes the refunds still due, and counts them", async () => {
    account.refund.mockResolvedValue(refund("rfnd_9"));
    answer({
      deposits_to_check: () => [],
      deposit_refunds_due: () => [DUE],
      payment_account_credentials: () => CREDENTIALS,
      record_deposit_refund: () => null,
    });
    await expect(runDepositSweep()).resolves.toEqual({
      checked: 0,
      paid: 0,
      expired: 0,
      refunded: 1,
      failed: 0,
    });
    expect(calls("record_deposit_refund")).toEqual([
      { p_deposit_id: "dep-1", p_payment_id: "pay_1", p_refund_id: "rfnd_9" },
    ]);
  });
});

const DUE = {
  id: "dep-1",
  tenant_id: T,
  payment_id: "pay_1",
  amount: "100.00",
  currency: "INR",
  reason: "cancelled",
};

describe("refundEndedBooking (Task 10.7)", () => {
  it("refunds what the booking rules give back, straight away", async () => {
    account.refund.mockResolvedValue(refund("rfnd_1"));
    answer({
      deposit_refunds_due: () => [DUE],
      payment_account_credentials: () => CREDENTIALS,
      record_deposit_refund: () => null,
    });
    await expect(refundEndedBooking(T, "appt-1")).resolves.toBe(true);
    expect(calls("deposit_refunds_due")).toEqual([{ p_tenant_id: T, p_appointment_id: "appt-1" }]);
    expect(account.refund).toHaveBeenCalledWith("pay_1", {
      amountMinor: 10000,
      notes: { deposit_id: "dep-1", reason: "cancelled" },
    });
    expect(calls("record_deposit_refund")).toEqual([
      { p_deposit_id: "dep-1", p_payment_id: "pay_1", p_refund_id: "rfnd_1" },
    ]);
  });

  it("reuses a refund Razorpay already has", async () => {
    account.listRefunds.mockResolvedValue([refund("rfnd_0", "failed"), refund("rfnd_1")]);
    answer({
      deposit_refunds_due: () => [DUE],
      payment_account_credentials: () => CREDENTIALS,
      record_deposit_refund: () => null,
    });
    await expect(refundEndedBooking(T, "appt-1")).resolves.toBe(true);
    expect(account.refund).not.toHaveBeenCalled();
    expect(calls("record_deposit_refund")).toMatchObject([{ p_refund_id: "rfnd_1" }]);
  });

  it("does nothing when nothing is due, and leaves failures to the job", async () => {
    answer({ deposit_refunds_due: () => [] });
    await expect(refundEndedBooking(T, "appt-1")).resolves.toBe(false);
    expect(getCollectionAccount).not.toHaveBeenCalled();

    account.refund.mockRejectedValue(
      new PaymentProviderError("razorpay", 400, { description: "low balance" }),
    );
    answer({ deposit_refunds_due: () => [DUE], payment_account_credentials: () => CREDENTIALS });
    await expect(refundEndedBooking(T, "appt-1")).resolves.toBe(false);
    expect(calls("record_deposit_refund")).toEqual([]);

    rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "down" } });
    await expect(refundEndedBooking(T, "appt-1")).resolves.toBe(false);
  });
});
