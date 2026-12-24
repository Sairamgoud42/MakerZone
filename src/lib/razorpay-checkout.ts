/**
 * Razorpay Standard Checkout in the browser: checkout.js, loaded once when
 * someone pays. Two kinds: the owner paying the platform's subscription
 * (subscription_id), and a customer paying a booking deposit into the
 * business's own account (order_id, Task 10.6). The CSP allows it where
 * either is paid (src/lib/http/security-headers.ts).
 */

/** What Checkout hands the page after a subscription payment. */
export interface RazorpaySuccess {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
}

/** What Checkout hands the page after an order's payment. */
export interface RazorpayOrderSuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayFailure {
  error?: { code?: string; description?: string; reason?: string };
}

export interface RazorpayOptions {
  key: string;
  subscription_id: string;
  name: string;
  description?: string;
  prefill?: { name?: string; email?: string };
  notes?: Record<string, string>;
  handler: (response: RazorpaySuccess) => void;
  modal?: { ondismiss?: () => void };
}

export interface RazorpayOrderOptions {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description?: string;
  prefill?: { name?: string; email?: string; contact?: string };
  /** Seconds until Checkout gives up. */
  timeout?: number;
  handler: (response: RazorpayOrderSuccess) => void;
  modal?: { ondismiss?: () => void };
}

export interface RazorpayCheckout {
  open(): void;
  on(event: "payment.failed", callback: (response: RazorpayFailure) => void): void;
}

/** One constructor per kind, so each handler gets its own response. */
export interface RazorpayConstructor {
  new (options: RazorpayOptions): RazorpayCheckout;
  new (options: RazorpayOrderOptions): RazorpayCheckout;
}

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

export const CHECKOUT_SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";

let loading: Promise<void> | null = null;

/** Loads checkout.js once; a failed load can be tried again. */
export function loadRazorpay(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = CHECKOUT_SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("Razorpay Checkout didn't load."));
    };
    document.head.appendChild(script);
  });
  return loading;
}
