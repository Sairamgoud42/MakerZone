"use client";

/**
 * The customer portal (FR-APT-14, Task 10.8): signing in with a code sent to
 * the phone number a customer booked with, then their bookings, each
 * cancellable online until the booking rules' cut-off.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, CircleCheck, CircleX, Clock, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { Turnstile } from "@/components/shared/turnstile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiFetch, isApiError } from "@/lib/query";
import {
  APPOINTMENT_STATUS_LABEL,
  CUSTOMER_CODE_MINUTES,
  cancelBlockedText,
  formatBookingDate,
  formatSlotTime,
  splitBookings,
  type AppointmentStatus,
  type CustomerBooking,
} from "@/modules/appointments";
import { formatMoney } from "@/modules/core";

function problem(error: Error): string {
  if (isApiError(error) && error.code === "VALIDATION_FAILED") {
    const issues = error.details?.issues as { message: string }[] | undefined;
    if (issues?.length) return issues.map((i) => i.message).join(" ");
  }
  return error.message;
}

const FORM = "flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-xs sm:p-6";

/** Phone number, then the code. */
export function CustomerSignIn({ siteKey }: { siteKey?: string }) {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  // A token works once: a new widget (key) after every attempt.
  const [captcha, setCaptcha] = useState<{ key: number; token?: string }>({ key: 0 });

  const send = useMutation({
    mutationFn: () =>
      apiFetch<{ data: { sent: boolean } }>("/api/public/customer/otp/send", {
        method: "POST",
        json: { phone, ...(captcha.token ? { captchaToken: captcha.token } : {}) },
      }),
    onSuccess: () => setSent(true),
    onSettled: () => setCaptcha((c) => ({ key: c.key + 1 })),
  });
  const verify = useMutation({
    mutationFn: () =>
      apiFetch<{ data: { name: string | null } }>("/api/public/customer/otp/verify", {
        method: "POST",
        json: { phone, code },
      }),
    onSuccess: () => router.refresh(),
  });

  if (!sent) {
    return (
      <form
        method="post"
        className={FORM}
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <p className="text-muted-foreground">
          Enter the phone number you booked with. We&apos;ll send you a code to sign in.
        </p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="customer-phone">Phone number</Label>
          <Input
            id="customer-phone"
            type="tel"
            autoComplete="tel"
            required
            maxLength={20}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="h-9 max-w-xs"
          />
        </div>
        {siteKey && (
          <Turnstile
            key={captcha.key}
            siteKey={siteKey}
            action="customer_sign_in"
            onToken={(token) => setCaptcha((c) => ({ key: c.key, token }))}
          />
        )}
        {send.error && (
          <p role="alert" className="text-sm text-destructive">
            {problem(send.error)}
          </p>
        )}
        <Button
          type="submit"
          className="self-start"
          disabled={!phone.trim() || send.isPending || (!!siteKey && captcha.token === undefined)}
        >
          {send.isPending ? "Sending…" : "Send me a code"}
        </Button>
      </form>
    );
  }

  return (
    <form
      method="post"
      className={FORM}
      onSubmit={(e) => {
        e.preventDefault();
        verify.mutate();
      }}
    >
      <p className="text-muted-foreground" data-testid="code-sent">
        If you&apos;ve booked with us using {phone}, we&apos;ve sent you a 6-digit code by text
        message, WhatsApp or email. It works for {CUSTOMER_CODE_MINUTES} minutes.
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="customer-code">Code</Label>
        <Input
          id="customer-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
          className="h-9 max-w-[10rem] tracking-widest"
        />
      </div>
      {verify.error && (
        <p role="alert" className="text-sm text-destructive">
          {problem(verify.error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={code.length !== 6 || verify.isPending}>
          {verify.isPending ? "Checking…" : "Sign in"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setSent(false);
            setCode("");
            verify.reset();
          }}
        >
          Use another number, or send a new code
        </Button>
      </div>
    </form>
  );
}

const STATUS_TEXT: Partial<Record<string, string>> = {
  booked: "Requested: the business will confirm it",
  no_show: "Missed",
};

const STATUS_LOOK: Partial<Record<string, { tone: StatusTone; icon: LucideIcon }>> = {
  booked: { tone: "warning", icon: Clock },
  confirmed: { tone: "info", icon: CalendarCheck },
  checked_in: { tone: "info", icon: CalendarCheck },
  in_progress: { tone: "info", icon: CalendarCheck },
  completed: { tone: "success", icon: CircleCheck },
  cancelled: { tone: "neutral", icon: CircleX },
  no_show: { tone: "danger", icon: CircleX },
};

function depositLine(booking: CustomerBooking): string | null {
  const d = booking.deposit;
  if (!d) return null;
  const amount = formatMoney(d.amount, d.currency);
  if (d.status === "paid") return `Deposit of ${amount} paid.`;
  if (d.status === "refunded" || d.status === "refunding") {
    const back = formatMoney(d.refundAmount ?? d.amount, d.currency);
    return d.status === "refunded"
      ? `${back} of your deposit has been refunded: your bank usually shows it within 5 to 7 working days.`
      : `${back} of your deposit is being refunded.`;
  }
  return null;
}

function cancelNote(booking: CustomerBooking): string {
  const refund = booking.cancel.refund;
  const d = booking.deposit;
  if (refund === null || !d) return "Cancel this booking?";
  if (refund <= 0)
    return "Cancel this booking? As the booking rules say, the deposit isn't refunded.";
  return refund >= d.amount
    ? `Cancel this booking? Your deposit of ${formatMoney(d.amount, d.currency)} is refunded in full.`
    : `Cancel this booking? ${formatMoney(refund, d.currency)} of your deposit of ${formatMoney(d.amount, d.currency)} is refunded.`;
}

function BookingCard({ booking, upcoming }: { booking: CustomerBooking; upcoming: boolean }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const cancel = useMutation({
    mutationFn: () =>
      apiFetch<{ data: CustomerBooking }>(`/api/public/me/bookings/${booking.id}/cancel`, {
        method: "POST",
        json: {},
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["my-bookings"] }),
  });
  const date = booking.localStart.slice(0, 10);
  const status =
    STATUS_TEXT[booking.status] ?? APPOINTMENT_STATUS_LABEL[booking.status as AppointmentStatus];
  const blocked = upcoming ? cancelBlockedText(booking) : null;
  const deposit = depositLine(booking);

  return (
    <li
      className="flex flex-col gap-2 rounded-xl border bg-card p-4 shadow-xs"
      data-testid="my-booking"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">{booking.services || "Appointment"}</p>
        <span data-testid="my-booking-status">
          <StatusBadge
            {...(STATUS_LOOK[booking.status] ?? { tone: "neutral" })}
            className="h-auto text-left whitespace-normal"
          >
            {status ?? booking.status}
          </StatusBadge>
        </span>
      </div>
      <p className="text-sm">
        {formatBookingDate(date)} at {formatSlotTime(booking.localStart)}
        {booking.staffName ? ` with ${booking.staffName}` : ""} · {booking.branchName}
      </p>
      <p className="text-sm text-muted-foreground">
        {formatMoney(booking.total, booking.currency)}
      </p>
      {deposit && (
        <p className="text-sm text-muted-foreground" data-testid="my-booking-deposit">
          {deposit}
        </p>
      )}
      {blocked && (
        <p className="text-sm text-muted-foreground" data-testid="my-booking-late">
          {blocked}
        </p>
      )}
      {upcoming && booking.cancel.allowed && !confirming && (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => setConfirming(true)}
        >
          Cancel booking
        </Button>
      )}
      {upcoming && booking.cancel.allowed && confirming && (
        <div
          className="flex flex-col gap-2 rounded-lg border bg-muted/50 p-3"
          data-testid="cancel-confirm"
        >
          <p className="text-sm">{cancelNote(booking)}</p>
          {cancel.error && (
            <p role="alert" className="text-sm text-destructive">
              {problem(cancel.error)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="destructive"
              size="sm"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate()}
            >
              {cancel.isPending ? "Cancelling…" : "Yes, cancel it"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Keep it
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

/** The signed-in customer's bookings. */
export function MyBookings({ name }: { name: string }) {
  const router = useRouter();
  const bookings = useQuery({
    queryKey: ["my-bookings"],
    queryFn: () =>
      apiFetch<{ data: { bookings: CustomerBooking[] } }>("/api/public/me/bookings").then(
        (r) => r.data.bookings,
      ),
  });
  const signOut = useMutation({
    mutationFn: () => apiFetch<void>("/api/public/customer/logout", { method: "POST" }),
    onSuccess: () => router.refresh(),
  });
  const { upcoming, past } = splitBookings(bookings.data ?? []);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p data-testid="signed-in-as">Signed in as {name}</p>
        <Button
          variant="ghost"
          size="sm"
          disabled={signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          Sign out
        </Button>
      </div>
      {bookings.isPending ? (
        <CardSkeleton />
      ) : bookings.error ? (
        <p role="alert" className="text-destructive">
          {problem(bookings.error)}
        </p>
      ) : (
        <>
          <section className="flex flex-col gap-3">
            <h2 className="font-heading text-lg font-semibold">Upcoming</h2>
            {upcoming.length === 0 ? (
              <EmptyState icon={CalendarCheck}>
                <span data-testid="no-upcoming">No upcoming bookings.</span>
              </EmptyState>
            ) : (
              <ul className="flex flex-col gap-3">
                {upcoming.map((b) => (
                  <BookingCard key={b.id} booking={b} upcoming />
                ))}
              </ul>
            )}
          </section>
          {past.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="font-heading text-lg font-semibold">Past and cancelled</h2>
              <ul className="flex flex-col gap-3">
                {past.map((b) => (
                  <BookingCard key={b.id} booking={b} upcoming={false} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
