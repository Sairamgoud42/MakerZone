/**
 * Tasks 10.6 and 10.7: booking deposits and their refunds, through the real
 * routes, PostgREST and Vault.
 * Only Razorpay is stood in for (its REST API, in fetch); everything else is
 * the local stack. (Every rule in detail: pgTAP 080 and 081.)
 *
 *   Mira owns "Moss" (Main): Asha cuts hair there every day 09:00–18:00.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as checkDeposit } from "@/app/api/public/booking/[id]/deposit/route";
import { POST as cancel } from "@/app/api/v1/appointments/[id]/cancel/route";
import { GET as getOffer, POST as book } from "@/app/api/public/booking/route";
import { GET as getSlots } from "@/app/api/public/booking/slots/route";
import { PUT as putPolicy } from "@/app/api/v1/booking-policies/[scope]/route";
import {
  DELETE as disconnect,
  GET as getAccount,
  PUT as connect,
} from "@/app/api/v1/payment-account/route";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
  new Date(Date.now() + 14 * 86_400_000),
);
const KEY_ID = "rzp_test_moss000001";
const KEY_SECRET = "moss-key-secret-1";
const RAZORPAY = "https://api.razorpay.com/v1";

/** Razorpay, as far as deposits go: keys, orders, an order's payments, refunds. */
const razorpay = {
  orders: [] as {
    id: string;
    amount: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }[],
  payments: [] as Record<string, unknown>[],
  refunds: [] as {
    id: string;
    payment_id: string;
    amount: number;
    notes: Record<string, string>;
  }[],
};

describe.skipIf(!INTEGRATION)("booking deposits", () => {
  let mira: TestUser;
  let moss: string, main: string, cut: string, asha: string;
  let settled: { id: string; deposit: string } | undefined;
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    mira = await createUser("mira-deposits");
    const created = await userClient(mira.token).rpc("provision_tenant", {
      p_slug: slug("moss-deposits"),
      p_legal_name: "Moss",
      p_display_name: "Moss",
      p_business_type: "salon",
      p_timezone: "Asia/Kolkata",
    });
    if (created.error) throw created.error;
    moss = created.data;
    const admin = adminClient();
    const branch = await admin
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", moss)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;

    const service = await admin
      .from("services")
      .insert({ tenant_id: moss, name: "Cut", duration_min: 30, price: 400 })
      .select("id")
      .single();
    if (service.error) throw service.error;
    cut = service.data.id;
    const staff = await admin
      .from("staff")
      .insert({ tenant_id: moss, display_name: "Asha" })
      .select("id")
      .single();
    if (staff.error) throw staff.error;
    asha = staff.data.id;
    for (const insert of [
      admin.from("staff_branches").insert({ tenant_id: moss, staff_id: asha, branch_id: main }),
      admin.from("staff_services").insert({ tenant_id: moss, staff_id: asha, service_id: cut }),
      admin.from("staff_availability").insert(
        [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          tenant_id: moss,
          staff_id: asha,
          branch_id: main,
          weekday,
          start_time: "09:00",
          end_time: "18:00",
        })),
      ),
    ]) {
      const { error } = await insert;
      if (error) throw error;
    }
  });

  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url.startsWith(RAZORPAY)) return realFetch(input, init);
      const path = url.slice(RAZORPAY.length);
      const auth = new Headers(init?.headers).get("authorization");
      if (auth !== `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString("base64")}`) {
        return Response.json(
          { error: { code: "BAD_REQUEST_ERROR", description: "Authentication failed" } },
          { status: 401 },
        );
      }
      if (path === "/orders?count=1") return Response.json({ items: [] });
      if (path === "/orders" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          amount: number;
          currency: string;
          receipt: string;
          notes: Record<string, string>;
        };
        const order = { id: `order_moss${razorpay.orders.length + 1}`, ...body };
        razorpay.orders.push(order);
        return Response.json({ ...order, entity: "order", status: "created" });
      }
      const payments = /^\/orders\/([^/]+)\/payments$/.exec(path);
      if (payments) {
        return Response.json({
          items: razorpay.payments.filter((p) => p.order_id === payments[1]),
        });
      }
      const refunds = /^\/payments\/([^/]+)\/refunds$/.exec(path);
      if (refunds) {
        return Response.json({
          items: razorpay.refunds
            .filter((r) => r.payment_id === refunds[1])
            .map((r) => ({ ...r, entity: "refund", status: "processed" })),
        });
      }
      const refund = /^\/payments\/([^/]+)\/refund$/.exec(path);
      if (refund && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          amount: number;
          notes: Record<string, string>;
        };
        const made = {
          id: `rfnd_moss${razorpay.refunds.length + 1}`,
          payment_id: refund[1],
          amount: body.amount,
          notes: body.notes,
        };
        razorpay.refunds.push(made);
        return Response.json({ ...made, entity: "refund", status: "processed" });
      }
      return Response.json({ error: { description: `not faked: ${path}` } }, { status: 404 });
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const owner = (method: string, body?: unknown) => ({
    token: mira.token,
    tenantId: moss,
    method,
    body,
  });
  const site = () => ({ headers: { "x-mz-site-tenant-id": moss } });
  const rules = (body: Record<string, unknown>) =>
    call(putPolicy, "/api/v1/booking-policies/business", {
      ...owner("PUT", body),
      params: { scope: "business" },
    });

  it("connects the business's own Razorpay account, keeping its secret in Vault", async () => {
    expect((await call(getAccount, "/api/v1/payment-account", owner("GET"))).json).toBeNull();

    // A deposit needs the account first.
    const early = await rules({ onlineBooking: true, depositType: "fixed", depositValue: 100 });
    expect(early.status).toBe(409);
    expect(early.json.error).toMatchObject({ code: "CONFLICT" });

    const refused = await call(
      connect,
      "/api/v1/payment-account",
      owner("PUT", { keyId: KEY_ID, keySecret: "not-the-secret" }),
    );
    expect(refused.status).toBe(422);
    expect(refused.json.error).toMatchObject({
      code: "VALIDATION_FAILED",
      details: { issues: [{ path: "keySecret" }] },
    });

    const connected = await call(
      connect,
      "/api/v1/payment-account",
      owner("PUT", { keyId: KEY_ID, keySecret: KEY_SECRET }),
    );
    expect(connected.status).toBe(200);
    expect(connected.json).toMatchObject({ provider: "razorpay", keyId: KEY_ID, mode: "test" });

    // Only the server reads the secret back, decrypted from Vault.
    const credentials = await adminClient().rpc("payment_account_credentials", {
      p_tenant_id: moss,
    });
    expect(credentials.data).toEqual({
      provider: "razorpay",
      key_id: KEY_ID,
      key_secret: KEY_SECRET,
    });
    const asOwner = await userClient(mira.token)
      .from("tenant_payment_accounts")
      .select("key_id")
      .eq("tenant_id", moss);
    expect(asOwner.data).toEqual([{ key_id: KEY_ID }]);
  });

  it("takes the deposit when booking online, and records it once Razorpay has it", async () => {
    const on = await rules({ onlineBooking: true, depositType: "fixed", depositValue: 100 });
    expect(on.status).toBe(200);
    expect(on.json).toMatchObject({ depositType: "fixed", depositValue: 100 });

    const offer = await call(getOffer, "/api/public/booking", site());
    expect(offer.json.data).toMatchObject({
      branches: [{ id: main, deposit: { type: "fixed", value: 100 } }],
    });

    const free = await call(
      getSlots,
      `/api/public/booking/slots?branchId=${main}&serviceId=${cut}&date=${DAY}`,
      site(),
    );
    const slot = (free.json.data as { startAt: string }[])[0];
    expect(slot).toBeDefined();
    const booked = await call(book, "/api/public/booking", {
      ...site(),
      method: "POST",
      body: {
        branchId: main,
        serviceId: cut,
        startAt: slot!.startAt,
        name: "Ravi Kumar",
        phone: "98000 00002",
        email: "ravi@example.com",
      },
    });
    expect(booked.status).toBe(201);
    const booking = booked.json.data as {
      id: string;
      deposit: { id: string; status: string; amount: number };
      checkout: { keyId: string; orderId: string; amountMinor: number; currency: string };
    };
    expect(booking.deposit).toMatchObject({ status: "pending", amount: 100, currency: "INR" });
    expect(booking.checkout).toMatchObject({
      keyId: KEY_ID,
      orderId: "order_moss1",
      amountMinor: 10000,
      currency: "INR",
      businessName: "Moss",
      description: "Deposit for Cut",
    });
    expect(razorpay.orders).toEqual([
      {
        id: "order_moss1",
        amount: 10000,
        currency: "INR",
        receipt: booking.deposit.id,
        notes: { deposit_id: booking.deposit.id },
      },
    ]);

    // Checkout says it's paid: not believed until Razorpay has the payment.
    const ask = () =>
      call(checkDeposit, `/api/public/booking/${booking.id}/deposit`, {
        ...site(),
        method: "POST",
        params: { id: booking.id },
      });
    expect((await ask()).json.data).toMatchObject({ deposit: { status: "pending" } });

    razorpay.payments.push({
      id: "pay_moss1",
      entity: "payment",
      amount: 10000,
      currency: "INR",
      status: "captured",
      method: "upi",
      order_id: "order_moss1",
      created_at: Math.floor(Date.now() / 1000),
    });
    const paid = await ask();
    expect(paid.status).toBe(200);
    expect(paid.json.data).toMatchObject({ deposit: { status: "paid" }, checkout: null });

    const stored = await adminClient()
      .from("appointment_deposits")
      .select("status, payment_id, payment_method")
      .eq("id", booking.deposit.id)
      .single();
    expect(stored.data).toEqual({ status: "paid", payment_id: "pay_moss1", payment_method: "upi" });
    settled = { id: booking.id, deposit: booking.deposit.id };
  });

  it("refunds the deposit as the booking rules say when the booking is cancelled (Task 10.7)", async () => {
    expect(settled).toBeDefined();
    const appt = await adminClient()
      .from("appointments")
      .select("version")
      .eq("id", settled!.id)
      .single();
    const cancelled = await call(cancel, `/api/v1/appointments/${settled!.id}/cancel`, {
      ...owner("POST", { version: appt.data!.version, reason: "Customer can't come" }),
      params: { id: settled!.id },
    });
    expect(cancelled.status).toBe(200);
    // Two weeks ahead, before the cut-off: the built-in rules refund it in full, at once.
    expect(cancelled.json).toMatchObject({
      status: "cancelled",
      deposit: { status: "refunded", refundAmount: 100, refundReason: "cancelled" },
    });
    expect(razorpay.refunds).toEqual([
      {
        id: "rfnd_moss1",
        payment_id: "pay_moss1",
        amount: 10000,
        notes: { deposit_id: settled!.deposit, reason: "cancelled" },
      },
    ]);
    const stored = await adminClient()
      .from("appointment_deposits")
      .select("status, refund_id, refund_amount")
      .eq("id", settled!.deposit)
      .single();
    expect(stored.data).toEqual({
      status: "refunded",
      refund_id: "rfnd_moss1",
      refund_amount: 100,
    });
  });

  it("keeps the account while booking rules ask for deposits", async () => {
    const refused = await call(disconnect, "/api/v1/payment-account", owner("DELETE"));
    expect(refused.status).toBe(409);
    expect(refused.json.error).toMatchObject({ code: "CONFLICT" });

    expect((await rules({ depositType: "none" })).status).toBe(200);
    expect((await call(disconnect, "/api/v1/payment-account", owner("DELETE"))).status).toBe(204);
    expect((await call(getAccount, "/api/v1/payment-account", owner("GET"))).json).toBeNull();
  });
});
