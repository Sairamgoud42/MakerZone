/**
 * Payments adapter (§28: infrastructure adapters live in src/services): the
 * provider behind platform subscriptions (§16.3) and its incoming webhooks,
 * and a business's own account for its customers' deposits (Task 10.6).
 *
 * Without RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET there is no provider and no
 * self-service billing (Super Admin assigns plans by hand). Without
 * RAZORPAY_WEBHOOK_SECRET, /api/webhooks/razorpay answers 404.
 */
import "server-only";

import { serverEnv } from "@/lib/env/server";

import { razorpayCollections, razorpayProvider, razorpayWebhooks } from "./razorpay";
import type { CollectionAccount, PaymentProvider, WebhookReceiver } from "./types";

export * from "./types";

/** The configured provider, or null when billing isn't set up. */
export function getPaymentProvider(): PaymentProvider | null {
  const { RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret } = serverEnv;
  return keyId && keySecret ? razorpayProvider({ keyId, keySecret }) : null;
}

/** Razorpay's webhooks, or null when no webhook secret is set. */
export function getWebhookReceiver(): WebhookReceiver | null {
  const secret = serverEnv.RAZORPAY_WEBHOOK_SECRET;
  return secret ? razorpayWebhooks(secret) : null;
}

/** A business's own Razorpay account, from its keys (kept in Vault). */
export function getCollectionAccount(keys: {
  keyId: string;
  keySecret: string;
}): CollectionAccount {
  return razorpayCollections(keys);
}
