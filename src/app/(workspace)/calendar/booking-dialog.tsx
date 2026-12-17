"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { UpgradeLink } from "@/components/shared/upgrade-link";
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
  MAX_APPOINTMENT_SERVICES,
  dayLabel,
  fromLocal,
  labelMinutes,
  minutesLabel,
  type Appointment,
} from "@/modules/appointments";
import { formatMoney, priceAtBranch } from "@/modules/core";
import type { QuotaWarning } from "@/modules/tenants";

import { CustomerPicker, type PickedCustomer } from "./customer-picker";
import { problem } from "./problem";
import type { CalendarBranch, CalendarService, CalendarStaff } from "./types";

export const SELECT = "h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm";

/** Where the booking starts: the time clicked, maybe in someone's column. */
export interface BookingStart {
  date: string;
  minutes: number;
  staffId?: string;
}

interface Props {
  tenantId: string;
  currency: string;
  branch: CalendarBranch;
  /** Who takes bookings at the branch. */
  staff: CalendarStaff[];
  services: CalendarService[];
  start: BookingStart;
  canAddCustomers: boolean;
  onClose: () => void;
}

interface Row {
  key: number;
  serviceId: string;
  staffId: string;
}

/**
 * Books a customer for one or more services, one after another. The database
 * checks the time; a refusal is shown here and nothing is booked.
 */
export function BookingDialog({
  tenantId,
  currency,
  branch,
  staff,
  services,
  start,
  canAddCustomers,
  onClose,
}: Props) {
  const queryClient = useQueryClient();
  const offered = services.filter((s) => priceAtBranch(s, branch.id) !== null);
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [rows, setRows] = useState<Row[]>([
    { key: 0, serviceId: "", staffId: start.staffId ?? "" },
  ]);
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(minutesLabel(start.minutes));
  const [notes, setNotes] = useState("");
  // One per opening: a retried request books once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const chosen = rows.flatMap((r) => offered.filter((s) => s.id === r.serviceId));
  const minutes = chosen.reduce((sum, s) => sum + s.durationMin, 0);
  const total = chosen.reduce((sum, s) => sum + (priceAtBranch(s, branch.id) ?? 0), 0);
  const ready =
    customer !== null &&
    rows.every((r) => r.serviceId) &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    /^\d{2}:\d{2}$/.test(time);

  const book = useMutation({
    mutationFn: () =>
      apiFetch<Appointment & { warnings?: QuotaWarning[] }>("/api/v1/appointments", {
        method: "POST",
        headers: { "x-tenant-id": tenantId },
        json: {
          branchId: branch.id,
          customerId: customer?.id,
          startAt: fromLocal(date, labelMinutes(time), branch.timeZone).toISOString(),
          services: rows.map((r) => ({
            serviceId: r.serviceId,
            ...(r.staffId ? { staffId: r.staffId } : {}),
          })),
          ...(notes.trim() ? { notes } : {}),
          idempotencyKey,
        },
      }),
    onSuccess: (booked) => {
      toast.success(
        `Booked ${customer?.name ?? "the appointment"} on ${dayLabel(date)} at ${time}.`,
      );
      const near = booked.warnings?.find((w) => w.metric === "appointments_per_month");
      if (near) {
        toast.warning(
          `${near.used.toLocaleString("en-IN")} appointments booked this month: close to your plan's limit.`,
        );
      }
      void queryClient.invalidateQueries({ queryKey: ["appointments", tenantId] });
      onClose();
    },
  });

  const update = (key: number, patch: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !book.isPending) book.mutate();
          }}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>New appointment</DialogTitle>
            <DialogDescription>
              {branch.name} · times in {branch.timeZone}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="booking-customer">Customer</Label>
            <CustomerPicker
              tenantId={tenantId}
              value={customer}
              onChange={setCustomer}
              canAdd={canAddCustomers}
            />
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-sm font-medium">Services, one after another</legend>
            {rows.map((row, i) => (
              <div key={row.key} className="flex items-center gap-2">
                <select
                  aria-label={`Service ${i + 1}`}
                  required
                  value={row.serviceId}
                  onChange={(e) => update(row.key, { serviceId: e.target.value })}
                  className={SELECT}
                >
                  <option value="" disabled>
                    Choose a service
                  </option>
                  {offered.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.durationMin} min
                    </option>
                  ))}
                </select>
                <select
                  aria-label={`Who does service ${i + 1}`}
                  value={row.staffId}
                  onChange={(e) => update(row.key, { staffId: e.target.value })}
                  className={SELECT}
                >
                  <option value="">Anyone free</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                {rows.length > 1 && (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove service ${i + 1}`}
                    onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </div>
            ))}
            {rows.length < MAX_APPOINTMENT_SERVICES && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() =>
                  setRows((all) => [
                    ...all,
                    { key: Math.max(...all.map((r) => r.key)) + 1, serviceId: "", staffId: "" },
                  ])
                }
              >
                <Plus aria-hidden /> Add another service
              </Button>
            )}
          </fieldset>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="booking-date">Day</Label>
              <Input
                id="booking-date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="booking-time">Starts</Label>
              <Input
                id="booking-time"
                type="time"
                required
                step={branch.step * 60}
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="booking-notes">Notes</Label>
            <textarea
              id="booking-notes"
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="rounded-md border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </div>

          {chosen.length > 0 && (
            <p className="text-muted-foreground">
              {minutes} min of services · {formatMoney(total, currency)}
            </p>
          )}
          {book.error && (
            <p role="alert" className="text-destructive">
              {problem(book.error)} <UpgradeLink error={book.error} />
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || book.isPending}>
              {book.isPending ? "Booking…" : "Book"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
