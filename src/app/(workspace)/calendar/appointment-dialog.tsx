"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiFetch } from "@/lib/query";
import {
  APPOINTMENT_STATUS_LABEL,
  DEPOSIT_STATUS_LABEL,
  REFUND_REASON_LABEL,
  STATUS_ACTION_LABEL,
  STATUS_CHANGES,
  appointmentTotal,
  dayLabel,
  fromLocal,
  labelMinutes,
  minutesLabel,
  toLocal,
  type Appointment,
  type AppointmentInvoice,
  type AppointmentReminder,
  type AppointmentStatus,
  type AppointmentStatusChange,
  type TargetStatus,
} from "@/modules/appointments";
import { INVOICE_STATUS_LABELS, formatMoney } from "@/modules/core";
import { CHANNEL_LABELS } from "@/modules/notifications";
import type { CustomerMembership } from "@/modules/salon";

import { SELECT } from "./booking-dialog";
import { problem } from "./problem";
import type { CalendarBranch, CalendarStaff } from "./types";

export interface MoveRequest {
  startAt: string;
  lineId?: string;
  staffId?: string;
}

interface Props {
  tenantId: string;
  appointment: Appointment;
  branch: CalendarBranch;
  /** Who takes bookings at the branch. */
  staff: CalendarStaff[];
  staffName: (id: string) => string;
  serviceName: (id: string) => string;
  currency: string;
  /** May move it and change its status (appointments.appointment.update). */
  canUpdate: boolean;
  /** May bill it (core.invoice.create and appointments.appointment.update). */
  canBill: boolean;
  /** May see invoices (core.invoice.view): shows the one it has. */
  canViewInvoices: boolean;
  /** May refund a deposit in full when cancelling (core.refund.create, Task 10.7). */
  canRefund?: boolean;
  onMove: (move: MoveRequest) => Promise<unknown>;
  onStatus: (status: TargetStatus, reason?: string, refundInFull?: boolean) => Promise<unknown>;
  /** May bill with the customer's membership sessions. */
  canUseMemberships?: boolean;
  /** Bills it (and so completes it); useMemberships: with the sessions the customer has. */
  onBill: (useMemberships: boolean) => Promise<{ invoice: AppointmentInvoice }>;
  onClose: () => void;
}

/** The status changes offered for each status; cancelling has its own button. */
const ACTIONS: Record<AppointmentStatus, TargetStatus[]> = {
  booked: ["confirmed", "checked_in", "no_show"],
  confirmed: ["checked_in", "no_show"],
  checked_in: ["in_progress", "completed"],
  in_progress: ["completed"],
  completed: [],
  cancelled: [],
  no_show: ["checked_in"],
};

const DONE: Record<TargetStatus, string> = {
  confirmed: "Confirmed.",
  checked_in: "Checked in.",
  in_progress: "Started.",
  completed: "Completed.",
  cancelled: "Cancelled.",
  no_show: "Marked as a no-show.",
};

/**
 * An appointment's details: its status changes, billing, its reminders, its
 * history, and a form to move it (the keyboard way to drag).
 */
export function AppointmentDialog({
  tenantId,
  appointment: a,
  branch,
  staff,
  staffName,
  serviceName,
  currency,
  canUpdate,
  canBill,
  canViewInvoices,
  canUseMemberships,
  canRefund = false,
  onMove,
  onStatus,
  onBill,
  onClose,
}: Props) {
  const tz = branch.timeZone;
  const start = toLocal(a.startAt, tz);
  const end = toLocal(a.endAt, tz);
  const movable = canUpdate && (a.status === "booked" || a.status === "confirmed");

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{a.customer?.name ?? "Appointment"}</DialogTitle>
          <DialogDescription>
            {dayLabel(start.date)}, {minutesLabel(start.minutes)}–{minutesLabel(end.minutes)} ·{" "}
            {APPOINTMENT_STATUS_LABEL[a.status]}
            {a.customer?.phone && ` · ${a.customer.phone}`}
          </DialogDescription>
        </DialogHeader>

        <ul className="flex flex-col divide-y rounded-lg border">
          {a.lines.map((l) => (
            <li key={l.id} className="flex items-baseline justify-between gap-3 px-3 py-2">
              <span>
                <span className="font-medium">{serviceName(l.serviceId)}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {staffName(l.staffId)} · {minutesLabel(toLocal(l.startAt, tz).minutes)}–
                  {minutesLabel(toLocal(l.endAt, tz).minutes)}
                </span>
              </span>
              <span className="tabular-nums">{formatMoney(l.price, currency)}</span>
            </li>
          ))}
          <li className="flex justify-between gap-3 px-3 py-2 font-medium">
            <span>Total</span>
            <span className="tabular-nums">{formatMoney(appointmentTotal(a), currency)}</span>
          </li>
        </ul>
        {(a.notes || a.rescheduleCount > 0 || a.source === "online") && (
          <div className="flex flex-col gap-1 text-muted-foreground">
            {a.notes && <p className="whitespace-pre-line text-foreground">{a.notes}</p>}
            {a.source === "online" && <p>Booked online.</p>}
            {a.deposit && (
              <p data-testid="appointment-deposit">
                {DEPOSIT_STATUS_LABEL[a.deposit.status]}:{" "}
                {formatMoney(a.deposit.amount, a.deposit.currency)}
                {a.deposit.status === "pending" &&
                  `, until ${minutesLabel(toLocal(a.deposit.expiresAt, tz).minutes)}. Not paid by then, the booking is cancelled.`}
                {a.deposit.status === "paid" &&
                  (a.status === "cancelled" || a.status === "no_show"
                    ? " (online). Kept: the booking rules give nothing back."
                    : " (online; it comes off the bill).")}
                {(a.deposit.status === "refunding" || a.deposit.status === "refunded") &&
                  a.deposit.refundAmount != null &&
                  `. ${formatMoney(a.deposit.refundAmount, a.deposit.currency)} ${
                    a.deposit.status === "refunded" ? "refunded" : "to refund"
                  }${a.deposit.refundReason ? ` (${REFUND_REASON_LABEL[a.deposit.refundReason]})` : ""}${
                    a.deposit.refundAmount < a.deposit.amount
                      ? `; ${formatMoney(a.deposit.amount - a.deposit.refundAmount, a.deposit.currency)} kept`
                      : ""
                  }.`}
              </p>
            )}
            {a.rescheduleCount > 0 && (
              <p>
                Moved {a.rescheduleCount} time{a.rescheduleCount === 1 ? "" : "s"}.
              </p>
            )}
          </div>
        )}
        {a.status === "cancelled" && a.cancelledReason && (
          <p className="text-muted-foreground">Cancelled: {a.cancelledReason}</p>
        )}

        {canUpdate && (
          <StatusActions
            key={a.version}
            appointment={a}
            canRefund={canRefund}
            onStatus={onStatus}
          />
        )}
        <Billing
          tenantId={tenantId}
          appointment={a}
          currency={currency}
          canBill={canBill}
          canViewInvoices={canViewInvoices}
          canUseMemberships={canUseMemberships}
          serviceName={serviceName}
          onBill={onBill}
        />
        <Reminders tenantId={tenantId} appointment={a} timeZone={tz} />
        <History tenantId={tenantId} appointment={a} timeZone={tz} />

        {movable ? (
          <MoveForm
            appointment={a}
            branch={branch}
            staff={staff}
            staffName={staffName}
            serviceName={serviceName}
            onMove={onMove}
            onDone={onClose}
          />
        ) : (
          <DialogFooter showCloseButton />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MoveForm({
  appointment: a,
  branch,
  staff,
  staffName,
  serviceName,
  onMove,
  onDone,
}: Pick<Props, "branch" | "staff" | "staffName" | "serviceName" | "onMove"> & {
  appointment: Appointment;
  onDone: () => void;
}) {
  const tz = branch.timeZone;
  const start = toLocal(a.startAt, tz);
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(minutesLabel(start.minutes));
  const [lineId, setLineId] = useState(a.lines[0]?.id ?? "");
  const line = a.lines.find((l) => l.id === lineId);
  const [staffId, setStaffId] = useState(line?.staffId ?? "");
  const choices = [
    ...staff.map((s) => ({ id: s.id, name: s.name })),
    ...a.lines
      .filter((l) => !staff.some((s) => s.id === l.staffId))
      .map((l) => ({ id: l.staffId, name: staffName(l.staffId) })),
  ].filter((c, i, all) => all.findIndex((o) => o.id === c.id) === i);

  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time);
  const startAt = valid ? fromLocal(date, labelMinutes(time), tz).toISOString() : "";
  const changesStaff = line !== undefined && staffId !== "" && staffId !== line.staffId;
  const changed = valid && (Date.parse(startAt) !== Date.parse(a.startAt) || changesStaff);

  const move = useMutation({
    mutationFn: () => onMove({ startAt, ...(changesStaff ? { lineId, staffId } : {}) }),
    onSuccess: () => {
      toast.success(`Moved to ${dayLabel(date)} at ${time}.`);
      onDone();
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && !move.isPending) move.mutate();
      }}
      className="flex flex-col gap-3"
    >
      <p className="font-medium">Move</p>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="move-date">Day</Label>
          <Input
            id="move-date"
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="move-time">Starts</Label>
          <Input
            id="move-time"
            type="time"
            required
            step={branch.step * 60}
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
        </div>
        {a.lines.length > 1 && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="move-line">Service</Label>
            <select
              id="move-line"
              value={lineId}
              onChange={(e) => {
                setLineId(e.target.value);
                setStaffId(a.lines.find((l) => l.id === e.target.value)?.staffId ?? "");
              }}
              className={SELECT}
            >
              {a.lines.map((l) => (
                <option key={l.id} value={l.id}>
                  {serviceName(l.serviceId)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="move-staff">With</Label>
          <select
            id="move-staff"
            value={staffId}
            onChange={(e) => setStaffId(e.target.value)}
            className={SELECT}
          >
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {move.error && (
        <p role="alert" className="text-destructive">
          {problem(move.error)}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Close
        </Button>
        <Button type="submit" disabled={!changed || move.isPending}>
          {move.isPending ? "Moving…" : "Move"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The next steps for its status, and cancelling (with a reason) where allowed. */
function StatusActions({
  appointment: a,
  canRefund,
  onStatus,
}: {
  appointment: Appointment;
  canRefund: boolean;
  onStatus: Props["onStatus"];
}) {
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [inFull, setInFull] = useState(false);
  const paidDeposit = a.deposit?.status === "paid" ? a.deposit : null;
  const change = useMutation({
    mutationFn: (v: { status: TargetStatus; reason?: string; refundInFull?: boolean }) =>
      onStatus(v.status, v.reason, v.refundInFull),
    onSuccess: (_, v) => toast.success(DONE[v.status]),
  });
  const actions = ACTIONS[a.status];
  const cancellable = STATUS_CHANGES[a.status].includes("cancelled");
  if (actions.length === 0 && !cancellable) return null;

  return (
    <section aria-label="Status" className="flex flex-col gap-2">
      {cancelling ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!change.isPending) {
              change.mutate({ status: "cancelled", reason, refundInFull: inFull || undefined });
            }
          }}
          className="flex flex-col gap-2 rounded-lg border p-3"
        >
          <Label htmlFor="cancel-reason">Why is it cancelled? (optional)</Label>
          <textarea
            id="cancel-reason"
            rows={2}
            maxLength={500}
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="rounded-md border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          {paidDeposit && (
            <p className="text-sm text-muted-foreground" data-testid="cancel-deposit">
              The {formatMoney(paidDeposit.amount, paidDeposit.currency)} deposit is refunded as the
              booking rules say (in time or late).
            </p>
          )}
          {paidDeposit && canRefund && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={inFull}
                onChange={(e) => setInFull(e.target.checked)}
              />
              <span>Refund the deposit in full instead (the business called it off)</span>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setCancelling(false)}>
              Keep it
            </Button>
            <Button type="submit" variant="destructive" size="sm" disabled={change.isPending}>
              {change.isPending ? "Cancelling…" : "Cancel appointment"}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {actions.map((s) => (
            <Button
              key={s}
              type="button"
              size="sm"
              variant={s === "no_show" ? "outline" : "secondary"}
              disabled={change.isPending}
              onClick={() => change.mutate({ status: s })}
            >
              {STATUS_ACTION_LABEL[s]}
            </Button>
          ))}
          {cancellable && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-destructive"
              disabled={change.isPending}
              onClick={() => setCancelling(true)}
            >
              {STATUS_ACTION_LABEL.cancelled}
            </Button>
          )}
        </div>
      )}
      {change.error && (
        <p role="alert" className="text-destructive">
          {problem(change.error)}
        </p>
      )}
    </section>
  );
}

/** Not billed: cancelled appointments and no-shows. */
const BILLABLE: readonly AppointmentStatus[] = [
  "booked",
  "confirmed",
  "checked_in",
  "in_progress",
  "completed",
];

/** The services that sessions the customer has left cover, one session each. */
function coveredBySessions(
  serviceIds: readonly string[],
  held: readonly CustomerMembership[],
): string[] {
  const left = new Map<string, number>();
  for (const s of held.flatMap((m) => m.services)) {
    left.set(s.serviceId, (left.get(s.serviceId) ?? 0) + s.sessions - s.used);
  }
  return serviceIds.filter((id) => {
    const n = left.get(id) ?? 0;
    left.set(id, n - 1);
    return n > 0;
  });
}

/** Its invoice; or billing it in one step, which completes it too. */
function Billing({
  tenantId,
  appointment: a,
  currency,
  canBill,
  canViewInvoices,
  canUseMemberships = false,
  serviceName,
  onBill,
}: Pick<
  Props,
  | "tenantId"
  | "currency"
  | "canBill"
  | "canViewInvoices"
  | "canUseMemberships"
  | "serviceName"
  | "onBill"
> & {
  appointment: Appointment;
}) {
  const [confirming, setConfirming] = useState(false);
  const existing = useQuery({
    queryKey: ["appointment-invoice", tenantId, a.id, a.version],
    queryFn: ({ signal }) =>
      apiFetch<{ data: AppointmentInvoice | null }>(`/api/v1/appointments/${a.id}/invoice`, {
        signal,
        headers: { "x-tenant-id": tenantId },
      }).then((r) => r.data),
    enabled: canViewInvoices,
  });
  const [useSessions, setUseSessions] = useState(true);
  const held = useQuery({
    queryKey: ["customer-memberships", tenantId, a.customerId],
    queryFn: ({ signal }) =>
      apiFetch<{ data: CustomerMembership[] }>(
        `/api/v1/customers/${a.customerId}/memberships?usable=true`,
        { signal, headers: { "x-tenant-id": tenantId } },
      ).then((r) => r.data),
    enabled: confirming && canUseMemberships,
  });
  const covered = coveredBySessions(
    a.lines.map((l) => l.serviceId),
    held.data ?? [],
  );
  const bill = useMutation({
    mutationFn: () => onBill(covered.length > 0 && useSessions),
    onSuccess: (r) => {
      setConfirming(false);
      toast.success(`Billed: ${r.invoice.invoiceNumber}.`);
    },
  });
  const invoice = bill.data?.invoice ?? existing.data;

  if (invoice) {
    return (
      <section
        aria-label="Invoice"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
      >
        <span>
          Billed: <span className="font-medium">{invoice.invoiceNumber}</span> ·{" "}
          <span className="tabular-nums">{formatMoney(invoice.grandTotal, currency)}</span> ·{" "}
          {INVOICE_STATUS_LABELS[invoice.status]}
        </span>
        <Button asChild size="sm" variant="outline">
          <Link href={`/invoices/${invoice.id}`}>Open invoice</Link>
        </Button>
      </section>
    );
  }
  if (!canBill || !BILLABLE.includes(a.status) || (canViewInvoices && existing.isPending)) {
    return null;
  }

  return (
    <section aria-label="Billing" className="flex flex-col gap-2">
      {confirming ? (
        <div className="flex flex-col gap-2 rounded-lg border p-3">
          <p>
            Bill {a.lines.length === 1 ? "this service" : `these ${a.lines.length} services`} at the
            prices above
            {a.status === "completed" ? "?" : ", and mark the appointment completed?"}
          </p>
          {covered.length > 0 && (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={useSessions}
                onChange={(e) => setUseSessions(e.target.checked)}
              />
              <span>
                Use the customer&apos;s membership for {covered.map(serviceName).join(", ")}: no
                charge
              </span>
            </label>
          )}
          {held.isError && (
            <p role="alert" className="text-destructive">
              Couldn&apos;t check the customer&apos;s memberships: {held.error.message}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Not yet
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={bill.isPending || held.isLoading}
              onClick={() => bill.mutate()}
            >
              {bill.isPending ? "Billing…" : "Create invoice"}
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button type="button" size="sm" onClick={() => setConfirming(true)}>
            Bill
          </Button>
        </div>
      )}
      {bill.error && (
        <p role="alert" className="text-destructive">
          {problem(bill.error)}
        </p>
      )}
    </section>
  );
}

/** "Mon 4 Jan 10:30" in the branch's time zone. */
function localWhen(instant: string, timeZone: string): string {
  const at = toLocal(instant, timeZone);
  return `${dayLabel(at.date)} ${minutesLabel(at.minutes)}`;
}

function reminderStatus(r: AppointmentReminder, timeZone: string): string {
  switch (r.status) {
    case "scheduled":
      return `scheduled for ${localWhen(r.sendAt, timeZone)}`;
    case "sent":
      return `sent ${localWhen(r.sentAt ?? r.sendAt, timeZone)}`;
    case "failed":
      return `couldn't be sent (due ${localWhen(r.sendAt, timeZone)})`;
    case "cancelled":
      return `cancelled when something changed (was due ${localWhen(r.sendAt, timeZone)})`;
  }
}

const reminderLine = (r: AppointmentReminder, timeZone: string) =>
  `${CHANNEL_LABELS[r.channel]}: ${reminderStatus(r, timeZone)}`;

/**
 * Its reminders (FR-APT-15): by email, and by WhatsApp or SMS; latest first.
 * The database keeps them in step with it, the customer and their choices.
 */
function Reminders({
  tenantId,
  appointment: a,
  timeZone,
}: {
  tenantId: string;
  appointment: Appointment;
  timeZone: string;
}) {
  const reminders = useQuery({
    // A change may move or cancel one.
    queryKey: ["appointment-reminders", tenantId, a.id, a.version],
    queryFn: ({ signal }) =>
      apiFetch<{ data: AppointmentReminder[] }>(`/api/v1/appointments/${a.id}/reminders`, {
        signal,
        headers: { "x-tenant-id": tenantId },
      }).then((r) => r.data),
  });
  if (!reminders.data) return null;
  if (reminders.data.length === 0) {
    return a.status === "booked" || a.status === "confirmed" ? (
      <p className="text-muted-foreground">
        No reminder: the customer can&apos;t be reached on a channel the business uses, reminders
        are off, or it was booked after the reminder time.
      </p>
    ) : null;
  }

  return (
    <section aria-label="Reminders" className="flex flex-col gap-1">
      <p className="font-medium">Reminders</p>
      <ul className="flex flex-col gap-1 text-muted-foreground">
        {reminders.data.map((r) => (
          <li key={r.id}>{reminderLine(r, timeZone)}</li>
        ))}
      </ul>
    </section>
  );
}

/** The booking and each status change since, oldest first. */
function History({
  tenantId,
  appointment: a,
  timeZone,
}: {
  tenantId: string;
  appointment: Appointment;
  timeZone: string;
}) {
  const history = useQuery({
    // A new version may bring a new entry.
    queryKey: ["appointment-history", tenantId, a.id, a.version],
    queryFn: ({ signal }) =>
      apiFetch<{ data: AppointmentStatusChange[] }>(`/api/v1/appointments/${a.id}/history`, {
        signal,
        headers: { "x-tenant-id": tenantId },
      }).then((r) => r.data),
  });
  const when = (instant: string) => localWhen(instant, timeZone);

  return (
    <section aria-label="History" className="flex flex-col gap-1">
      <p className="font-medium">History</p>
      {history.isPending ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : history.isError ? (
        <p className="text-destructive">{history.error.message}</p>
      ) : (
        <ol className="flex flex-col gap-1 text-muted-foreground">
          {history.data.map((h) => (
            <li key={`${h.changedAt}-${h.toStatus}`}>
              <span className="text-foreground">{APPOINTMENT_STATUS_LABEL[h.toStatus]}</span> ·{" "}
              {when(h.changedAt)}
              {h.changedBy && ` · ${h.changedBy}`}
              {h.late && " · late under the booking rules"}
              {h.reason && <span className="block">“{h.reason}”</span>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
