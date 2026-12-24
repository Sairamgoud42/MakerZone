/**
 * The business's own Razorpay account (Task 10.6). Client-safe. Customers pay
 * booking deposits into it; the platform never holds their money. The key
 * secret is kept in Supabase Vault and never read back: the business can
 * only replace it or disconnect the account.
 */
import { z } from "zod";

/** As the database checks it (tenant_payment_accounts.key_id). */
export const RAZORPAY_KEY_ID_PATTERN = /^rzp_(test|live)_[A-Za-z0-9]{6,40}$/;

export interface PaymentAccount {
  provider: "razorpay";
  keyId: string;
  /** Test keys take test payments only (no money moves). */
  mode: "test" | "live";
  connectedAt: string;
}

export const paymentAccountMode = (keyId: string): PaymentAccount["mode"] =>
  keyId.startsWith("rzp_live_") ? "live" : "test";

export const paymentAccountSchema = z
  .object({
    keyId: z
      .string({ error: "Enter the key id from Razorpay." })
      .trim()
      .regex(RAZORPAY_KEY_ID_PATTERN, {
        error: "Enter the key id from Razorpay: it starts with rzp_live_ or rzp_test_.",
      }),
    keySecret: z
      .string({ error: "Enter the key secret from Razorpay." })
      .trim()
      .min(8, { error: "Enter the key secret from Razorpay." })
      .max(100, { error: "Enter the key secret from Razorpay." })
      .regex(/^\S+$/, { error: "The key secret has no spaces." }),
  })
  .strict();
export type PaymentAccountInput = z.infer<typeof paymentAccountSchema>;
