"use client";

/**
 * The booking portal's form (FR-APT-13, Task 7.11): branch, service, staff
 * member (or anyone), day, a free time, then the customer's name and phone.
 * The free times come from /api/public/booking/slots; the booking goes to
 * /api/public/booking, which checks every rule again. A time taken meanwhile
 * is refused there: the times are fetched again and the customer picks another.
 * Where the business asks for a deposit (Task 10.6), it is paid right after
 * booking (./deposit-payment).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, CircleCheck, CircleX, Clock } from "lucide-react";
import { useRef, useState } from "react";

import { ChoiceCard } from "@/components/shared/choice-card";
import { Turnstile } from "@/components/shared/turnstile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, isApiError } from "@/lib/query";
import { cn } from "@/lib/utils";
import {
  addDays,
  dayLabel,
  depositFor,
  describeRefunds,
  formatBookingDate,
  formatSlotTime,
  todayIn,
  type PortalBooking,
  type PortalBranch,
  type PortalBusiness,
  type PortalService,
  type PortalSlot,
} from "@/modules/appointments";
import { addressLines, formatMoney } from "@/modules/core";

import { DepositPayment } from "./deposit-payment";

const PANEL = "rounded-xl border bg-card p-4 shadow-xs sm:p-5";
const LEGEND = "mb-3 font-heading text-base font-medium";

/** What to tell the customer: the fields' own messages for a validation failure. */
function problem(error: Error): string {
  if (isApiError(error) && error.code === "VALIDATION_FAILED") {
    const issues = error.details?.issues as { message: string }[] | undefined;
    if (issues?.length) return issues.map((i) => i.message).join(" ");
  }
  return error.message;
}

/** Services by category, in the order the business lists them. */
function byCategory(services: PortalService[]): [string | null, PortalService[]][] {
  const groups = new Map<string | null, PortalService[]>();
  for (const service of services) {
    const group = groups.get(service.category) ?? [];
    group.push(service);
    groups.set(service.category, group);
  }
  return [...groups];
}

const slotsUrl = (query: Record<string, string>) =>
  `/api/public/booking/slots?${new URLSearchParams(query).toString()}`;

interface BookingRequest {
  branch: PortalBranch;
  service: PortalService;
  staffId: string;
  startAt: string;
}

interface Booked {
  booking: PortalBooking;
  branch: PortalBranch;
  service: PortalService;
}

export function BookingPortal({
  business,
  siteKey,
}: {
  business: PortalBusiness;
  /** The Turnstile site key; no CAPTCHA without one. */
  siteKey?: string;
}) {
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(business.branches[0].id);
  const branch = business.branches.find((b) => b.id === branchId) ?? business.branches[0];
  const [serviceId, setServiceId] = useState("");
  const service = branch.services.find((s) => s.id === serviceId);
  const [staffId, setStaffId] = useState("");
  const today = todayIn(branch.timeZone);
  const [date, setDate] = useState(today);
  const day = date < today ? today : date;
  const [startAt, setStartAt] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [offers, setOffers] = useState(false);
  // A token works once: a new widget (key) after every attempt.
  const [captcha, setCaptcha] = useState<{ key: number; token?: string }>({ key: 0 });
  // One per booking: a retried request books once.
  const idempotencyKey = useRef<string | null>(null);
  const [booked, setBooked] = useState<Booked | null>(null);

  const slots = useQuery({
    queryKey: ["portal-slots", branch.id, serviceId, staffId, day],
    queryFn: () =>
      apiFetch<{ data: PortalSlot[] }>(
        slotsUrl({
          branchId: branch.id,
          serviceId,
          date: day,
          ...(staffId ? { staffId } : {}),
        }),
      ).then((r) => r.data),
    enabled: service !== undefined,
    staleTime: 30 * 1000,
  });
  const slot = slots.data?.find((s) => s.startAt === startAt);

  const book = useMutation({
    mutationFn: (request: BookingRequest) => {
      idempotencyKey.current ??= crypto.randomUUID();
      return apiFetch<{ data: PortalBooking }>("/api/public/booking", {
        method: "POST",
        json: {
          branchId: request.branch.id,
          serviceId: request.service.id,
          staffId: request.staffId || null,
          startAt: request.startAt,
          name,
          phone,
          ...(email.trim() ? { email } : {}),
          ...(notes.trim() ? { notes } : {}),
          ...(offers ? { marketingConsent: true } : {}),
          idempotencyKey: idempotencyKey.current,
          ...(captcha.token ? { captchaToken: captcha.token } : {}),
        },
      }).then((r) => r.data);
    },
    onSuccess: (booking, request) => {
      idempotencyKey.current = null;
      setBooked({ booking, branch: request.branch, service: request.service });
    },
    onError: (error) => {
      // The booking wasn't kept (its deposit couldn't be paid): book anew.
      if (isApiError(error) && error.code === "CONFLICT") idempotencyKey.current = null;
      if (isApiError(error) && error.code === "SLOT_UNAVAILABLE") {
        setStartAt("");
        void queryClient.invalidateQueries({ queryKey: ["portal-slots"] });
      }
    },
    onSettled: () => setCaptcha((c) => ({ key: c.key + 1 })),
  });

  const chooseBranch = (id: string) => {
    const next = business.branches.find((b) => b.id === id);
    setBranchId(id);
    if (!next?.services.some((s) => s.id === serviceId)) setServiceId("");
    setStaffId("");
    setStartAt("");
  };
  const chooseService = (id: string) => {
    setServiceId(id);
    const next = branch.services.find((s) => s.id === id);
    if (!next?.staff.some((s) => s.id === staffId)) setStaffId("");
    setStartAt("");
  };
  const chooseDay = (value: string) => {
    setDate(value);
    setStartAt("");
  };

  if (booked) {
    const { booking } = booked;
    const deposit = booking.deposit;
    const kept = !deposit || deposit.status === "paid";
    return (
      <section
        aria-labelledby="booking-done"
        data-testid="booking-confirmation"
        className={cn(PANEL, "flex flex-col gap-3")}
      >
        <h2
          id="booking-done"
          className="flex items-center gap-2 font-heading text-xl font-semibold"
        >
          {kept ? (
            <CircleCheck aria-hidden className="size-5 shrink-0 text-success" />
          ) : deposit.status === "pending" ? (
            <Clock aria-hidden className="size-5 shrink-0 text-warning" />
          ) : (
            <CircleX aria-hidden className="size-5 shrink-0 text-destructive" />
          )}
          {kept
            ? "Booking requested"
            : deposit.status === "pending"
              ? "Pay the deposit to finish booking"
              : "Booking not kept"}
        </h2>
        <p>
          {booked.service.name} on {formatBookingDate(booking.localStart.slice(0, 10))} at{" "}
          {formatSlotTime(booking.localStart)}
          {booking.staffName ? ` with ${booking.staffName}` : ""}.
        </p>
        <p className="text-muted-foreground">
          {[booked.branch.name, ...addressLines(booked.branch.address as Record<string, string>)]
            .filter(Boolean)
            .join(", ")}
        </p>
        {deposit && (
          <DepositPayment
            booking={booking}
            autoOpen={deposit.status === "pending"}
            prefill={{
              name: name.trim() || undefined,
              contact: phone.trim() || undefined,
              email: email.trim() || undefined,
            }}
            onChange={(next) => setBooked((b) => (b ? { ...b, booking: next } : b))}
          />
        )}
        {kept && (
          <p className="text-muted-foreground">
            {business.name} will confirm it with you.
            {email.trim() ? " We've emailed you the details." : ""}
          </p>
        )}
        <Button
          variant="outline"
          className="self-start"
          onClick={() => {
            setBooked(null);
            setStartAt("");
            book.reset();
            void queryClient.invalidateQueries({ queryKey: ["portal-slots"] });
          }}
        >
          Book another appointment
        </Button>
      </section>
    );
  }

  const depositDue = service ? depositFor(branch.deposit, service.price) : null;
  const ready =
    slot !== undefined &&
    name.trim() !== "" &&
    phone.trim() !== "" &&
    (!siteKey || captcha.token !== undefined);

  return (
    <form
      method="post"
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && service && slot && !book.isPending) {
          book.mutate({ branch, service, staffId, startAt: slot.startAt });
        }
      }}
    >
      <div className="flex flex-col gap-1.5">
        {business.branches.length > 1 && (
          <>
            <Label htmlFor="portal-branch">Branch</Label>
            <NativeSelect
              id="portal-branch"
              value={branch.id}
              onChange={(e) => chooseBranch(e.target.value)}
              className="w-full"
            >
              {business.branches.map((b) => (
                <NativeSelectOption key={b.id} value={b.id}>
                  {b.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </>
        )}
        <p className="text-sm text-muted-foreground">
          {[
            business.branches.length > 1 ? null : branch.name,
            ...addressLines(branch.address as Record<string, string>),
            branch.phone,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>

      <div className={PANEL}>
        <fieldset className="flex min-w-0 flex-col gap-4">
          <legend className={LEGEND}>Service</legend>
          {byCategory(branch.services).map(([category, services]) => (
            <div key={category ?? ""} className="flex flex-col gap-2">
              {category && (
                <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  {category}
                </p>
              )}
              {services.map((s) => (
                <ChoiceCard
                  key={s.id}
                  type="radio"
                  name="service"
                  value={s.id}
                  checked={s.id === serviceId}
                  onChange={() => chooseService(s.id)}
                >
                  <span className="flex flex-1 flex-col gap-0.5">
                    <span className="font-medium">{s.name}</span>
                    {s.description && (
                      <span className="text-sm text-muted-foreground">{s.description}</span>
                    )}
                  </span>
                  <span className="text-sm whitespace-nowrap text-muted-foreground">
                    {s.durationMin} min · {formatMoney(s.price, business.currency)}
                  </span>
                </ChoiceCard>
              ))}
            </div>
          ))}
        </fieldset>
      </div>

      {service && (
        <div className={cn(PANEL, "flex flex-col gap-5")}>
          {service.staff.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="portal-staff">Staff member</Label>
              <NativeSelect
                id="portal-staff"
                value={staffId}
                onChange={(e) => {
                  setStaffId(e.target.value);
                  setStartAt("");
                }}
                className="w-full"
              >
                <NativeSelectOption value="">Anyone available</NativeSelectOption>
                {service.staff.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="portal-day">Day</Label>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon-lg"
                aria-label="Previous day"
                disabled={day <= today}
                onClick={() => chooseDay(addDays(day, -1))}
              >
                <ChevronLeft aria-hidden />
              </Button>
              <Input
                id="portal-day"
                type="date"
                min={today}
                required
                value={day}
                onChange={(e) => e.target.value && chooseDay(e.target.value)}
                className="h-9 w-auto"
              />
              <Button
                type="button"
                variant="outline"
                size="icon-lg"
                aria-label="Next day"
                onClick={() => chooseDay(addDays(day, 1))}
              >
                <ChevronRight aria-hidden />
              </Button>
            </div>
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">
              Time{" "}
              <span className="font-normal text-muted-foreground">
                · {dayLabel(day)} ({branch.timeZone})
              </span>
            </legend>
            {slots.isPending ? (
              <div role="status" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                <span className="sr-only">Finding free times…</span>
                {Array.from({ length: 8 }, (_, i) => (
                  <Skeleton key={i} className="h-9" />
                ))}
              </div>
            ) : slots.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {problem(slots.error)}
              </p>
            ) : slots.data.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="no-slots">
                No free times on {dayLabel(day)}. Try another day.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {slots.data.map((s) => (
                  <Button
                    key={s.startAt}
                    type="button"
                    size="lg"
                    variant={s.startAt === startAt ? "default" : "outline"}
                    aria-pressed={s.startAt === startAt}
                    onClick={() => setStartAt(s.startAt)}
                  >
                    {formatSlotTime(s.localStart)}
                  </Button>
                ))}
              </div>
            )}
          </fieldset>
        </div>
      )}

      <div className={PANEL}>
        <fieldset className="flex min-w-0 flex-col gap-4">
          <legend className={LEGEND}>Your details</legend>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="portal-name">Your name</Label>
            <Input
              id="portal-name"
              autoComplete="name"
              required
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-9"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="portal-phone">Phone number</Label>
            <Input
              id="portal-phone"
              type="tel"
              autoComplete="tel"
              required
              maxLength={30}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="h-9"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="portal-email">Email (optional)</Label>
            <Input
              id="portal-email"
              type="email"
              autoComplete="email"
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-9"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="portal-notes">Anything we should know? (optional)</Label>
            <Textarea
              id="portal-notes"
              rows={2}
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <label htmlFor="portal-offers" className="flex items-start gap-2 text-sm">
            <input
              id="portal-offers"
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={offers}
              onChange={(e) => setOffers(e.target.checked)}
            />
            <span>Send me offers and birthday greetings from {business.name} (optional).</span>
          </label>
          <p className="text-xs text-muted-foreground">
            {business.name} uses your details for this booking and its reminders. See its{" "}
            <a href="/privacy" target="_blank" className="underline underline-offset-4">
              privacy notice
            </a>
            .
          </p>
        </fieldset>
      </div>

      {siteKey && (
        <Turnstile
          key={captcha.key}
          siteKey={siteKey}
          action="booking"
          onToken={(token) => setCaptcha((c) => ({ key: c.key, token }))}
        />
      )}

      {service && slot && (
        <p className="font-medium" data-testid="booking-summary">
          {service.name} · {dayLabel(day)} at {formatSlotTime(slot.localStart)} ·{" "}
          {formatMoney(service.price, business.currency)}
        </p>
      )}
      {depositDue !== null && (
        <p className="text-sm text-muted-foreground" data-testid="deposit-notice">
          A deposit of {formatMoney(depositDue, business.currency)} is paid online when booking,
          into {business.name}&apos;s account. The rest is paid at the appointment.
        </p>
      )}
      {depositDue !== null && branch.deposit?.refunds && (
        <ul className="text-sm text-muted-foreground" data-testid="refund-rules">
          {describeRefunds(branch.deposit.refunds).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {book.error && (
        <p role="alert" className="text-sm text-destructive">
          {problem(book.error)}
        </p>
      )}

      <Button type="submit" size="lg" className="sm:self-start" disabled={!ready || book.isPending}>
        {book.isPending
          ? "Sending…"
          : depositDue !== null
            ? `Book and pay ${formatMoney(depositDue, business.currency)}`
            : "Request booking"}
      </Button>
    </form>
  );
}
