/**
 * The business's own Razorpay account (Task 10.6). Read through RLS
 * (business_admin.settings.view; the secret's column isn't readable at all);
 * connected and disconnected by the database functions
 * (business_admin.settings.manage), which keep the secret in Vault and audit.
 * Keys are tried with Razorpay before they are saved: at most 10 tries per
 * business per hour.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import { getCollectionAccount } from "@/services/payments";
import { takeRateLimits } from "@/services/rate-limit";
import type { Database } from "@/types/database";

import {
  paymentAccountMode,
  type PaymentAccount,
  type PaymentAccountInput,
} from "../payment-account";

type Client = SupabaseClient<Database>;

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const accountError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, {
    codes: {
      "22023": (e) => {
        const [field, ...rest] = e.message.split(": ");
        const path = field === "key_id" ? "keyId" : field === "key_secret" ? "keySecret" : null;
        return path
          ? new AppError("VALIDATION_FAILED", {
              details: { issues: [{ path, message: sentence(rest.join(": ")) }] },
              cause: e,
            })
          : new AppError("VALIDATION_FAILED", { message: sentence(e.message), cause: e });
      },
      P0002: (e) =>
        new AppError("NOT_FOUND", { message: "No Razorpay account is connected.", cause: e }),
      MZ008: (e) => new AppError("CONFLICT", { message: sentence(e.message), cause: e }),
      MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    },
  });

/** The connected account; null when there is none. */
export async function getPaymentAccount(
  client: Client,
  tenantId: string,
): Promise<PaymentAccount | null> {
  const { data, error } = await client
    .from("tenant_payment_accounts")
    .select("provider, key_id, connected_at")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw accountError(error);
  return data
    ? {
        provider: "razorpay",
        keyId: data.key_id,
        mode: paymentAccountMode(data.key_id),
        connectedAt: data.connected_at,
      }
    : null;
}

/**
 * Whether the business has an account connected, for anyone (e.g. who sets
 * booking rules without seeing the settings): yes or no only.
 */
export async function hasPaymentAccount(tenantId: string): Promise<boolean> {
  const { count, error } = await getSupabaseAdminClient()
    .from("tenant_payment_accounts")
    .select("tenant_id", { count: "exact", head: true })
    .eq("tenant_id", tenantId);
  if (error) throw accountError(error);
  return (count ?? 0) > 0;
}

/** Tries the keys with Razorpay, then saves them (replacing any before). */
export async function connectPaymentAccount(
  client: Client,
  tenantId: string,
  input: PaymentAccountInput,
): Promise<PaymentAccount> {
  await takeRateLimits([
    { bucket: "payment_account.verify", key: tenantId, windowSeconds: 3600, max: 10 },
  ]);
  let accepted: boolean;
  try {
    accepted = await getCollectionAccount(input).verifyKeys();
  } catch (cause) {
    logger.warn("payment account keys not verified", {
      tenant_id: tenantId,
      error: cause instanceof Error ? cause.message : String(cause),
    });
    throw new AppError("CONFLICT", {
      message: "Razorpay couldn't be reached to check the keys. Try again in a minute.",
      cause,
    });
  }
  if (!accepted) {
    throw new AppError("VALIDATION_FAILED", {
      message: "Razorpay didn't accept these keys.",
      details: {
        issues: [
          {
            path: "keySecret",
            message: "Razorpay didn't accept these keys. Check the key id and the key secret.",
          },
        ],
      },
    });
  }

  const { error } = await client.rpc("connect_payment_account", {
    p_tenant_id: tenantId,
    p_key_id: input.keyId,
    p_key_secret: input.keySecret,
  });
  if (error) throw accountError(error);
  const account = await getPaymentAccount(client, tenantId);
  if (!account) throw new AppError("INTERNAL", { message: "The account wasn't saved." });
  return account;
}

/** Disconnects it: refused while booking rules ask for deposits or deposits are being paid. */
export async function disconnectPaymentAccount(client: Client, tenantId: string): Promise<void> {
  const { error } = await client.rpc("disconnect_payment_account", { p_tenant_id: tenantId });
  if (error) throw accountError(error);
}
