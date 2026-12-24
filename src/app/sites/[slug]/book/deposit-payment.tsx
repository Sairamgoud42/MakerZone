"use client";

/**
 * Paying a booking's deposit (FR-APT-16, Task 10.6): Razorpay Checkout opens
 * with the order the server made, the money goes to the business's own
 * account. Whatever Checkout says, the page then asks the server, which asks
 * Razorpay (POST /api/public/booking/{id}/deposit); while Razorpay hasn't
 * seen the payment yet it asks again a few times. Not paid in time, the
 * booking is cancelled; a payment that comes too late is refunded.
 */
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/query";
import { loadRazorpay } from "@/lib/razorpay-checkout";
import { minutesLeft, type DepositCheckout, type PortalBooking } from "@/modules/appointments";
import { formatMoney } from "@/modules/core";

/** Asks after a payment: now, then every few seconds while still pending. */
const CHECKS = 6;
const CHECK_EVERY_MS = 3000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const askDeposit = (bookingId: string) =>
  apiFetch<{ data: PortalBooking }>(
    `/api/public/booking/${encodeURIComponent(bookingId)}/deposit`,
    {
      method: "POST",
    },
  ).then((r) => r.data);

async function checkDeposit(bookingId: string, paid: boolean): Promise<PortalBooking> {
  let booking = await askDeposit(bookingId);
  for (let i = 1; paid && i < CHECKS && booking.deposit?.status === "pending"; i += 1) {
    await wait(CHECK_EVERY_MS);
    booking = await askDeposit(bookingId);
  }
  return booking;
}

async function openCheckout(
  checkout: DepositCheckout,
  prefill: { name?: string; contact?: string; email?: string },
  events: { onPaid: () => void; onClosed: () => void; onFailed: (message: string) => void },
): Promise<void> {
  await loadRazorpay();
  const Razorpay = window.Razorpay;
  if (!Razorpay) throw new Error("Razorpay Checkout didn't load.");
  const razorpay = new Razorpay({
    key: checkout.keyId,
    order_id: checkout.orderId,
    amount: checkout.amountMinor,
    currency: checkout.currency,
    name: checkout.businessName,
    description: checkout.description,
    prefill,
    timeout: checkout.timeoutSeconds,
    handler: () => events.onPaid(),
    modal: { ondismiss: events.onClosed },
  });
  razorpay.on("payment.failed", (response) =>
    events.onFailed(response.error?.description ?? "The payment didn't go through."),
  );
  razorpay.open();
}

export function DepositPayment({
  booking,
  prefill,
  autoOpen,
  onChange,
}: {
  booking: PortalBooking;
  prefill: { name?: string; contact?: string; email?: string };
  /** Opens Checkout straight away (right after booking). */
  autoOpen: boolean;
  onChange: (booking: PortalBooking) => void;
}) {
  const deposit = booking.deposit;
  const [problem, setProblem] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const opened = useRef(false);

  const check = useMutation({
    mutationFn: (paid: boolean) => checkDeposit(booking.id, paid),
    onSuccess: (next) => onChange(next),
  });

  const pay = () => {
    if (!booking.checkout) return;
    setProblem(null);
    setOpening(true);
    openCheckout(booking.checkout, prefill, {
      onPaid: () => {
        setOpening(false);
        check.mutate(true);
      },
      onClosed: () => {
        setOpening(false);
        // Paid and closed before the handler ran, or not paid: ask anyway.
        check.mutate(false);
      },
      onFailed: (message) => setProblem(message),
    }).catch((error: unknown) => {
      setOpening(false);
      setProblem(error instanceof Error ? error.message : "Razorpay Checkout didn't open.");
    });
  };

  // Once, right after booking (a ref: effects run twice in development).
  useEffect(() => {
    if (!autoOpen || opened.current || !booking.checkout) return;
    opened.current = true;
    pay();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);

  // The minutes left, kept current.
  useEffect(() => {
    if (deposit?.status !== "pending") return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [deposit?.status]);

  if (!deposit) return null;
  const amount = formatMoney(deposit.amount, deposit.currency);

  if (deposit.status === "paid") {
    return (
      <p className="font-medium" data-testid="deposit-paid">
        Deposit of {amount} paid. Thank you!
      </p>
    );
  }
  if (
    (deposit.status === "refunded" || deposit.status === "refunding") &&
    deposit.refundReason &&
    deposit.refundReason !== "late"
  ) {
    const back = formatMoney(deposit.refundAmount ?? deposit.amount, deposit.currency);
    return (
      <p data-testid="deposit-refund">
        {deposit.refundReason === "no_show"
          ? "This booking was marked as missed."
          : "This booking was cancelled."}{" "}
        {deposit.status === "refunded"
          ? `${back} of your deposit has been refunded`
          : `${back} of your deposit is being refunded`}
        : your bank usually shows it within 5 to 7 working days.
      </p>
    );
  }
  if (deposit.status === "refunded") {
    return (
      <p data-testid="deposit-refunded">
        Your payment of {amount} came after the time to pay ran out, so it has been refunded in
        full.
      </p>
    );
  }
  if (deposit.status === "expired") {
    return (
      <p data-testid="deposit-expired">
        The deposit wasn&apos;t paid in time, so this booking wasn&apos;t kept. If you paid just
        now, it will be refunded in full.
      </p>
    );
  }

  const left = minutesLeft(deposit.expiresAt, new Date(now));
  return (
    <div className="flex flex-col gap-3" data-testid="deposit-pending">
      <p>
        Pay the deposit of <span className="font-medium">{amount}</span> to keep this time
        {left > 0 ? `: ${left === 1 ? "1 minute" : `${left} minutes`} left.` : "."}
      </p>
      {check.isPending ? (
        <p className="text-sm text-muted-foreground" role="status">
          Checking your payment…
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {booking.checkout && (
            <Button type="button" onClick={pay} disabled={opening}>
              {opening ? "Opening Razorpay…" : `Pay ${amount}`}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => check.mutate(false)}>
            I&apos;ve paid
          </Button>
        </div>
      )}
      {(problem ?? check.error) && (
        <p role="alert" className="text-sm text-destructive">
          {problem ?? check.error?.message}
        </p>
      )}
    </div>
  );
}
