/**
 * Razorpay (§16.3): the REST API for plans, subscriptions (and their paid
 * invoices), payments and refunds, and its signatures. Plain fetch with the
 * key pair (Basic auth); no SDK. A business's own account (Task 10.6) takes
 * one-off payments through orders (razorpayCollections).
 *
 * Signatures are HMAC-SHA256, hex, compared in constant time:
 *   webhook   the raw request body, with the webhook secret (X-Razorpay-Signature)
 *   checkout  `${razorpay_payment_id}|${subscription_id}` with the key secret,
 *             where subscription_id is the one we created, not the one the
 *             checkout hands back
 */
import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import {
  PaymentProviderError,
  type CollectionAccount,
  type CreatePlanInput,
  type CreateSubscriptionInput,
  type PaymentProvider,
  type ProviderCharge,
  type ProviderEvent,
  type ProviderOrder,
  type ProviderPayment,
  type ProviderRefund,
  type ProviderSubscription,
  type WebhookReceiver,
} from "./types";

const API_URL = "https://api.razorpay.com/v1";
const TIMEOUT_MS = 10_000;
/** Razorpay lists at most 100 at a time; 10 pages is over 80 years of monthly cycles. */
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

export const SIGNATURE_HEADER = "x-razorpay-signature";
export const EVENT_ID_HEADER = "x-razorpay-event-id";

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  /** For tests. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

/** Whether `signature` is the hex HMAC-SHA256 of `message` with `secret`. */
export function validSignature(message: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(message).digest("hex"));
  const given = Buffer.from(signature.trim().toLowerCase());
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// ── Razorpay's JSON → ours ─────────────────────────────────────────────────

type Entity = Record<string, unknown>;

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;
const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
/** Razorpay sends Unix seconds, or null. */
const instant = (value: unknown): Date | null =>
  typeof value === "number" && value > 0 ? new Date(value * 1000) : null;
/** Razorpay sends empty notes as [] and filled ones as an object. */
function notesOf(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Entity).map(([key, v]) => [key, typeof v === "string" ? v : String(v)]),
  );
}

function required(entity: Entity, key: string, kind: string): string {
  const value = text(entity[key]);
  if (!value) throw new Error(`Razorpay ${kind} without ${key}`);
  return value;
}

export function toSubscription(entity: Entity): ProviderSubscription {
  return {
    id: required(entity, "id", "subscription"),
    status: required(entity, "status", "subscription"),
    planId: required(entity, "plan_id", "subscription"),
    currentStart: instant(entity.current_start),
    currentEnd: instant(entity.current_end),
    chargeAt: instant(entity.charge_at),
    shortUrl: text(entity.short_url),
    paidCount: count(entity.paid_count) ?? 0,
    totalCount: count(entity.total_count),
    notes: notesOf(entity.notes),
  };
}

export function toPayment(entity: Entity): ProviderPayment {
  const errorCode = text(entity.error_code);
  const errorDescription = text(entity.error_description);
  return {
    id: required(entity, "id", "payment"),
    amountMinor: count(entity.amount) ?? 0,
    currency: text(entity.currency) ?? "INR",
    status: required(entity, "status", "payment"),
    method: text(entity.method),
    invoiceId: text(entity.invoice_id),
    orderId: text(entity.order_id),
    error:
      errorCode || errorDescription ? { code: errorCode, description: errorDescription } : null,
    createdAt: instant(entity.created_at) ?? new Date(0),
  };
}

/** A subscription's invoice as a charge, if it was paid. */
export function toCharge(entity: Entity): ProviderCharge | null {
  const paymentId = text(entity.payment_id);
  if (entity.status !== "paid" || !paymentId) return null;
  return {
    invoiceId: required(entity, "id", "invoice"),
    paymentId,
    periodStart: instant(entity.billing_start),
    periodEnd: instant(entity.billing_end),
    paidAt: instant(entity.paid_at),
  };
}

export function toOrder(entity: Entity): ProviderOrder {
  return {
    id: required(entity, "id", "order"),
    amountMinor: count(entity.amount) ?? 0,
    currency: text(entity.currency) ?? "INR",
    status: required(entity, "status", "order"),
  };
}

function toRefund(entity: Entity): ProviderRefund {
  return {
    id: required(entity, "id", "refund"),
    paymentId: required(entity, "payment_id", "refund"),
    amountMinor: count(entity.amount) ?? 0,
    status: required(entity, "status", "refund"),
    notes: notesOf(entity.notes),
  };
}

const entityIn = (payload: Entity, name: string): Entity | null => {
  const wrapper = payload[name];
  if (!wrapper || typeof wrapper !== "object") return null;
  const entity = (wrapper as Entity).entity;
  return entity && typeof entity === "object" ? (entity as Entity) : null;
};

/** When the event happened: signed, being in the body (the event id header is not). */
function createdAt(event: Entity): Date {
  const at = instant(event.created_at);
  if (!at) throw new Error("Razorpay event without created_at");
  return at;
}

/**
 * A webhook body as an event: { entity: "event", event, payload: { subscription:
 * { entity }, payment: { entity }, … }, created_at }. The id is the
 * x-razorpay-event-id header (unique per event); without it, a hash of the body.
 */
export function parseEvent(rawBody: string, headers: Headers): ProviderEvent {
  const body = JSON.parse(rawBody) as unknown;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("Razorpay event is not an object");
  }
  const event = body as Entity;
  const type = text(event.event);
  if (event.entity !== "event" || !type) throw new Error("Razorpay event without its type");
  const payload =
    event.payload && typeof event.payload === "object" ? (event.payload as Entity) : {};

  const subscription = entityIn(payload, "subscription");
  const payment = entityIn(payload, "payment");
  return {
    id:
      headers.get(EVENT_ID_HEADER)?.trim() ||
      `sha256:${createHash("sha256").update(rawBody).digest("hex")}`,
    type,
    createdAt: createdAt(event),
    subscription: subscription ? toSubscription(subscription) : null,
    payment: payment ? toPayment(payment) : null,
    payload: event,
  };
}

/** Incoming Razorpay webhooks, signed with `webhookSecret`. */
export function razorpayWebhooks(webhookSecret: string): WebhookReceiver {
  return {
    provider: "razorpay",
    verify: (rawBody, headers) =>
      validSignature(rawBody, headers.get(SIGNATURE_HEADER), webhookSecret),
    parse: parseEvent,
  };
}

// ── The API ────────────────────────────────────────────────────────────────

/** A call to the API with the key pair; Razorpay's refusals as PaymentProviderError. */
function razorpayClient(config: RazorpayConfig) {
  const baseUrl = config.baseUrl ?? API_URL;
  const fetchImpl = config.fetch ?? fetch;
  const authorization = `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64")}`;

  async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<Entity> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization,
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (cause) {
      throw new PaymentProviderError(
        "razorpay",
        0,
        { code: "NETWORK_ERROR", description: "Razorpay could not be reached." },
        { cause },
      );
    }
    const data = (await response.json().catch(() => null)) as Entity | null;
    if (!response.ok) {
      const error = (data?.error ?? {}) as Entity;
      throw new PaymentProviderError("razorpay", response.status, {
        code: text(error.code),
        description: text(error.description),
        field: text(error.field),
      });
    }
    if (!data) {
      throw new PaymentProviderError("razorpay", response.status, {
        description: "Razorpay answered without a body.",
      });
    }
    return data;
  }

  return call;
}

const items = (list: Entity): Entity[] =>
  Array.isArray(list.items) ? (list.items as Entity[]) : [];

export function razorpayProvider(config: RazorpayConfig): PaymentProvider {
  const call = razorpayClient(config);
  const seconds = (at: Date) => Math.floor(at.getTime() / 1000);

  return {
    name: "razorpay",
    publicKey: config.keyId,

    async createPlan(input: CreatePlanInput) {
      const plan = await call("POST", "/plans", {
        period: input.cycle,
        interval: 1,
        item: {
          name: input.name,
          amount: input.amountMinor,
          currency: input.currency,
          ...(input.description ? { description: input.description } : {}),
        },
        ...(input.notes ? { notes: input.notes } : {}),
      });
      return { id: required(plan, "id", "plan") };
    },

    async createSubscription(input: CreateSubscriptionInput) {
      return toSubscription(
        await call("POST", "/subscriptions", {
          plan_id: input.planId,
          total_count: input.totalCount,
          customer_notify: input.customerNotify ?? false,
          ...(input.startAt ? { start_at: seconds(input.startAt) } : {}),
          ...(input.notes ? { notes: input.notes } : {}),
        }),
      );
    },

    async fetchSubscription(id: string) {
      return toSubscription(await call("GET", `/subscriptions/${encodeURIComponent(id)}`));
    },

    async cancelSubscription(id: string, options: { atCycleEnd: boolean }) {
      return toSubscription(
        await call("POST", `/subscriptions/${encodeURIComponent(id)}/cancel`, {
          cancel_at_cycle_end: options.atCycleEnd,
        }),
      );
    },

    // A subscription's charges are the invoices Razorpay raised for its
    // cycles: GET /invoices?subscription_id=…, newest first, paged.
    async listCharges(subscriptionId) {
      const charges: ProviderCharge[] = [];
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const query = new URLSearchParams({
          subscription_id: subscriptionId,
          count: String(PAGE_SIZE),
          skip: String(page * PAGE_SIZE),
        });
        const listed = items(await call("GET", `/invoices?${query}`));
        for (const item of listed) {
          const charge = toCharge(item);
          if (charge) charges.push(charge);
        }
        if (listed.length < PAGE_SIZE) break;
      }
      const at = (charge: ProviderCharge) => (charge.paidAt ?? charge.periodStart)?.getTime() ?? 0;
      return charges.sort((a, b) => at(a) - at(b));
    },

    async fetchPayment(id) {
      return toPayment(await call("GET", `/payments/${encodeURIComponent(id)}`));
    },

    async refund(paymentId, input = {}) {
      return toRefund(
        await call("POST", `/payments/${encodeURIComponent(paymentId)}/refund`, {
          ...(input.amountMinor === undefined ? {} : { amount: input.amountMinor }),
          ...(input.notes ? { notes: input.notes } : {}),
        }),
      );
    },

    async listRefunds(paymentId) {
      const list = await call("GET", `/payments/${encodeURIComponent(paymentId)}/refunds`);
      return items(list).map(toRefund);
    },

    verifyCheckout({ subscriptionId, paymentId, signature }) {
      return validSignature(`${paymentId}|${subscriptionId}`, signature, config.keySecret);
    },
  };
}

/**
 * A business's own Razorpay account (Task 10.6): orders its customers pay
 * once (deposits), their payments and refunds. The money goes to the
 * business, never through the platform.
 */
export function razorpayCollections(config: RazorpayConfig): CollectionAccount {
  const call = razorpayClient(config);
  const payment = (id: string) => `/payments/${encodeURIComponent(id)}`;

  return {
    provider: "razorpay",
    publicKey: config.keyId,

    // Any authenticated call will do: listing one order needs no setup.
    async verifyKeys() {
      try {
        await call("GET", "/orders?count=1");
        return true;
      } catch (error) {
        if (error instanceof PaymentProviderError && error.status === 401) return false;
        throw error;
      }
    },

    async createOrder(input) {
      return toOrder(
        await call("POST", "/orders", {
          amount: input.amountMinor,
          currency: input.currency,
          receipt: input.receipt,
          ...(input.notes ? { notes: input.notes } : {}),
        }),
      );
    },

    async listOrderPayments(orderId) {
      const list = await call("GET", `/orders/${encodeURIComponent(orderId)}/payments`);
      return items(list).map(toPayment);
    },

    async capturePayment(paymentId, amountMinor, currency) {
      return toPayment(
        await call("POST", `${payment(paymentId)}/capture`, { amount: amountMinor, currency }),
      );
    },

    async refund(paymentId, input = {}) {
      return toRefund(
        await call("POST", `${payment(paymentId)}/refund`, {
          ...(input.amountMinor === undefined ? {} : { amount: input.amountMinor }),
          ...(input.notes ? { notes: input.notes } : {}),
        }),
      );
    },

    async listRefunds(paymentId) {
      return items(await call("GET", `${payment(paymentId)}/refunds`)).map(toRefund);
    },
  };
}
