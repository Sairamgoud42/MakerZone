"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { apiFetch } from "@/lib/query";
import {
  addDays,
  dayLabel,
  dayOfWeek,
  fromLocal,
  labelMinutes,
  mergeSpans,
  minutesLabel,
  previewMove,
  STATUS_ACTIONS,
  snapMinutes,
  spanOnDay,
  toLocal,
  weekDates,
  type Appointment,
  type AppointmentInvoice,
  type TargetStatus,
  type Span,
} from "@/modules/appointments";

import { AppointmentDialog, type MoveRequest } from "./appointment-dialog";
import { BookingDialog, type BookingStart } from "./booking-dialog";
import { TimeGrid, type GridBlock, type GridColumn } from "./time-grid";
import type { CalendarBranch, CalendarCan, CalendarService, CalendarStaff } from "./types";

export interface CalendarProps {
  tenantId: string;
  currency: string;
  branches: CalendarBranch[];
  initialBranchId: string;
  initialDate: string;
  initialView: "day" | "week";
  staff: CalendarStaff[];
  services: CalendarService[];
  can: CalendarCan;
}

type View = "day" | "week";
type QueryKey = readonly [string, string, string, string, string];

interface Move extends MoveRequest {
  appointment: Appointment;
  queryKey: QueryKey;
  /** A drag reports by toast; the form shows its own answer. */
  via: "drag" | "form";
}

// The minute, ticking; null while rendering on the server.
const subscribeMinute = (tick: () => void) => {
  const timer = setInterval(tick, 15_000);
  return () => clearInterval(timer);
};
const currentMinute = () => Math.floor(Date.now() / 60_000);
const noMinute = () => null;

const movable = (a: Appointment) => a.status === "booked" || a.status === "confirmed";
const unique = <T,>(values: T[]) => [...new Set(values)];

/**
 * A branch's appointments (FR-APT-11, Task 7.7): by staff member for a day, or
 * a week of days, on the branch's clock. Drag a block to move it (to another
 * staff member's column, in the day view), click free time to book.
 */
export function Calendar({
  tenantId,
  currency,
  branches,
  initialBranchId,
  initialDate,
  initialView,
  staff,
  services,
  can,
}: CalendarProps) {
  const queryClient = useQueryClient();
  const headers = { "x-tenant-id": tenantId };
  const [branchId, setBranchId] = useState(initialBranchId);
  const [view, setView] = useState<View>(initialView);
  const [date, setDate] = useState(initialDate);
  const [staffFilter, setStaffFilter] = useState("");
  const [showCancelled, setShowCancelled] = useState(false);
  const [booking, setBooking] = useState<BookingStart & { key: number }>();
  const [openId, setOpenId] = useState<string>();

  const branch = branches.find((b) => b.id === branchId) ?? branches[0];
  const tz = branch.timeZone;
  const minute = useSyncExternalStore(subscribeMinute, currentMinute, noMinute);
  const now = minute === null ? null : toLocal(minute * 60_000, tz);

  // Keep the place in the address, so a reload or a shared link shows the same.
  useEffect(() => {
    const params = new URLSearchParams({ date, view, branchId });
    window.history.replaceState(null, "", `?${params}`);
  }, [date, view, branchId]);

  const days = view === "day" ? [date] : weekDates(date);
  const from = fromLocal(days[0], 0, tz).toISOString();
  const to = fromLocal(addDays(days[days.length - 1], 1), 0, tz).toISOString();
  const queryKey: QueryKey = ["appointments", tenantId, branchId, from, to];
  const appointments = useQuery<Appointment[]>({
    queryKey,
    queryFn: ({ signal }) =>
      apiFetch<{ data: Appointment[] }>(
        `/api/v1/appointments?${new URLSearchParams({ from, to, branchId })}`,
        { signal, headers },
      ).then((r) => r.data),
    placeholderData: keepPreviousData,
  });

  const reschedule = useMutation({
    mutationFn: (m: Move) =>
      apiFetch<Appointment>(`/api/v1/appointments/${m.appointment.id}/reschedule`, {
        method: "POST",
        headers,
        json: {
          startAt: m.startAt,
          version: m.appointment.version,
          ...(m.lineId ? { lineId: m.lineId, staffId: m.staffId } : {}),
        },
      }),
    onMutate: async (m) => {
      await queryClient.cancelQueries({ queryKey: m.queryKey });
      const before = queryClient.getQueryData<Appointment[]>(m.queryKey);
      const change = m.lineId && m.staffId ? { lineId: m.lineId, staffId: m.staffId } : undefined;
      queryClient.setQueryData<Appointment[]>(m.queryKey, (list) =>
        list?.map((a) => (a.id === m.appointment.id ? previewMove(a, m.startAt, change) : a)),
      );
      return { before };
    },
    onError: (error, m, context) => {
      if (context?.before) queryClient.setQueryData(m.queryKey, context.before);
      if (m.via === "drag") toast.error(error.message);
    },
    onSuccess: (updated, m) => {
      queryClient.setQueryData<Appointment[]>(m.queryKey, (list) =>
        list?.map((a) => (a.id === updated.id ? updated : a)),
      );
      if (m.via === "drag") {
        const at = toLocal(updated.startAt, tz);
        toast.success(`Moved to ${dayLabel(at.date)} at ${minutesLabel(at.minutes)}.`);
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["appointments", tenantId] }),
  });

  // Confirm, check in, start, complete, cancel, no-show (from the details).
  const changeStatus = useMutation({
    mutationFn: (c: {
      appointment: Appointment;
      status: TargetStatus;
      reason?: string;
      refundInFull?: boolean;
    }) =>
      apiFetch<Appointment>(
        `/api/v1/appointments/${c.appointment.id}/${STATUS_ACTIONS[c.status]}`,
        {
          method: "POST",
          headers,
          json: {
            version: c.appointment.version,
            ...(c.reason ? { reason: c.reason } : {}),
            ...(c.refundInFull ? { refundInFull: true } : {}),
          },
        },
      ),
    onSuccess: (updated) =>
      queryClient.setQueryData<Appointment[]>(queryKey, (list) =>
        list?.map((a) => (a.id === updated.id ? updated : a)),
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["appointments", tenantId] }),
  });

  // Billing (from the details): its invoice, and the appointment completed.
  const bill = useMutation({
    mutationFn: ({
      appointment,
      useMemberships,
    }: {
      appointment: Appointment;
      useMemberships: boolean;
    }) =>
      apiFetch<{ invoice: AppointmentInvoice; appointment: Appointment }>(
        `/api/v1/appointments/${appointment.id}/invoice`,
        {
          method: "POST",
          headers,
          json: { version: appointment.version, ...(useMemberships ? { useMemberships } : {}) },
        },
      ),
    onSuccess: ({ invoice, appointment }) => {
      queryClient.setQueryData<Appointment[]>(queryKey, (list) =>
        list?.map((a) => (a.id === appointment.id ? appointment : a)),
      );
      queryClient.setQueryData(
        ["appointment-invoice", tenantId, appointment.id, appointment.version],
        invoice,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["appointments", tenantId] }),
  });

  const names = new Map(staff.map((s) => [s.id, s.name]));
  const staffName = (id: string) => names.get(id) ?? "Staff member";
  const colours = new Map(staff.map((s) => [s.id, s.colour]));
  const serviceNames = new Map(services.map((s) => [s.id, s.name]));
  const serviceName = (id: string) => serviceNames.get(id) ?? "Service";
  const bookable = staff.filter((s) => s.bookable && s.branchIds.includes(branch.id));
  const open = (staffId: string | null, day: string): Span[] =>
    mergeSpans(
      branch.hours
        .filter((h) => (staffId === null || h.staffId === staffId) && h.weekday === dayOfWeek(day))
        .map((h) => ({ start: labelMinutes(h.start), end: labelMinutes(h.end) })),
    );

  const shown = (appointments.data ?? []).filter(
    (a) =>
      (showCancelled || (a.status !== "cancelled" && a.status !== "no_show")) &&
      (view === "day" || !staffFilter || a.lines.some((l) => l.staffId === staffFilter)),
  );

  let columns: GridColumn[];
  const blocks: GridBlock[] = [];
  if (view === "day") {
    const ids = unique([
      ...bookable.map((s) => s.id),
      ...shown.flatMap((a) => a.lines.map((l) => l.staffId)),
    ]);
    columns = ids.map((id) => ({
      key: id,
      label: staffName(id),
      date,
      staffId: id,
      open: open(id, date),
    }));
    for (const a of shown) {
      for (const l of a.lines) {
        const span = spanOnDay(l.startAt, l.endAt, date, tz);
        if (!span) continue;
        blocks.push({
          ...span,
          key: `${a.id}:${l.id}`,
          columnKey: l.staffId,
          appointment: a,
          lineId: l.id,
          title: a.customer?.name ?? "Customer",
          detail: serviceName(l.serviceId),
          colour: colours.get(l.staffId) ?? null,
          movable: can.update && movable(a),
        });
      }
    }
  } else {
    columns = days.map((d) => ({
      key: d,
      label: dayLabel(d),
      date: d,
      staffId: null,
      open: open(staffFilter || null, d),
    }));
    for (const a of shown) {
      for (const d of days) {
        const span = spanOnDay(a.startAt, a.endAt, d, tz);
        if (!span) continue;
        blocks.push({
          ...span,
          key: `${a.id}:${d}`,
          columnKey: d,
          appointment: a,
          lineId: null,
          title: a.customer?.name ?? "Customer",
          detail: `${a.lines.map((l) => serviceName(l.serviceId)).join(", ")} · ${staffName(a.primaryStaffId)}`,
          colour: colours.get(a.primaryStaffId) ?? null,
          movable: can.update && movable(a),
        });
      }
    }
  }

  // Hours shown: working hours and appointments, whole hours, 08:00–20:00 if none.
  const spans = [...columns.flatMap((c) => c.open), ...blocks];
  const range: Span = spans.length
    ? {
        start: Math.floor(Math.min(...spans.map((s) => s.start)) / 60) * 60,
        end: Math.min(Math.ceil(Math.max(...spans.map((s) => s.end)) / 60) * 60, 24 * 60),
      }
    : { start: 8 * 60, end: 20 * 60 };

  const canBook = can.create && can.searchCustomers && services.length > 0;
  const book = (start: BookingStart) => setBooking({ ...start, key: Date.now() });

  const moveBlock = (block: GridBlock, column: GridColumn, start: number) => {
    const a = block.appointment;
    const line = block.lineId ? a.lines.find((l) => l.id === block.lineId) : undefined;
    const shownStart = line?.startAt ?? a.startAt;
    const delta = fromLocal(column.date, start, tz).getTime() - Date.parse(shownStart);
    const change =
      line && column.staffId && column.staffId !== line.staffId
        ? { lineId: line.id, staffId: column.staffId }
        : {};
    if (delta === 0 && !change.lineId) return;
    reschedule.mutate({
      appointment: a,
      startAt: new Date(Date.parse(a.startAt) + delta).toISOString(),
      ...change,
      queryKey,
      via: "drag",
    });
  };

  const opened = openId ? appointments.data?.find((a) => a.id === openId) : undefined;
  const step = view === "day" ? 1 : 7;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {branches.length > 1 && (
          <NativeSelect
            aria-label="Branch"
            value={branch.id}
            onChange={(e) => {
              setBranchId(e.target.value);
              setStaffFilter("");
            }}
          >
            {branches.map((b) => (
              <NativeSelectOption key={b.id} value={b.id}>
                {b.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
        <div role="group" aria-label="View" className="flex rounded-md border p-0.5">
          {(["day", "week"] as const).map((v) => (
            <Button
              key={v}
              type="button"
              size="sm"
              variant={view === v ? "secondary" : "ghost"}
              aria-pressed={view === v}
              onClick={() => setView(v)}
            >
              {v === "day" ? "Day" : "Week"}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label={view === "day" ? "Previous day" : "Previous week"}
            onClick={() => setDate(addDays(date, -step))}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setDate(toLocal(Date.now(), tz).date)}
          >
            Today
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label={view === "day" ? "Next day" : "Next week"}
            onClick={() => setDate(addDays(date, step))}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
        <Input
          type="date"
          aria-label="Go to day"
          value={date}
          onChange={(e) => e.target.value && setDate(e.target.value)}
          className="h-8 w-auto"
        />
        <h2 className="text-sm font-medium" aria-live="polite">
          {view === "day" ? dayLabel(date) : `${dayLabel(days[0])} – ${dayLabel(days[6])}`}{" "}
          {date.slice(0, 4)}
        </h2>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          {view === "week" && bookable.length > 0 && (
            <NativeSelect
              aria-label="Whose appointments"
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
              className="h-8 w-auto"
            >
              <NativeSelectOption value="">Everyone</NativeSelectOption>
              {bookable.map((s) => (
                <NativeSelectOption key={s.id} value={s.id}>
                  {s.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={showCancelled}
              onChange={(e) => setShowCancelled(e.target.checked)}
            />
            Show cancelled
          </label>
          {canBook && (
            <Button
              type="button"
              size="sm"
              onClick={() =>
                book({
                  date,
                  minutes: Math.min(
                    snapMinutes(now?.date === date ? now.minutes + branch.step : 600, branch.step),
                    24 * 60 - branch.step,
                  ),
                })
              }
            >
              <Plus aria-hidden /> New appointment
            </Button>
          )}
        </div>
      </div>

      {appointments.isError && (
        <p role="alert" className="text-sm text-destructive">
          {appointments.error.message}{" "}
          <button type="button" className="underline" onClick={() => appointments.refetch()}>
            Try again
          </button>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Times in {tz}.{" "}
        {appointments.isFetching
          ? "Loading…"
          : can.update
            ? "Drag an appointment to move it."
            : null}
        {canBook && " Click free time to book."}
      </p>

      {columns.length === 0 ? (
        <EmptyState>
          Nobody takes bookings at this branch yet, and nothing is booked here that day.
        </EmptyState>
      ) : (
        <TimeGrid
          columns={columns}
          blocks={blocks}
          range={range}
          step={branch.step}
          now={now}
          onPick={
            canBook
              ? (c, minutes) =>
                  book({ date: c.date, minutes, staffId: c.staffId ?? (staffFilter || undefined) })
              : undefined
          }
          onOpen={(b) => setOpenId(b.appointment.id)}
          onMove={can.update && !reschedule.isPending ? moveBlock : undefined}
        />
      )}

      {booking && (
        <BookingDialog
          key={booking.key}
          tenantId={tenantId}
          currency={currency}
          branch={branch}
          staff={bookable}
          services={services}
          start={booking}
          canAddCustomers={can.addCustomers}
          onClose={() => setBooking(undefined)}
        />
      )}
      {opened && (
        <AppointmentDialog
          key={opened.id}
          appointment={opened}
          branch={branch}
          staff={bookable}
          staffName={staffName}
          serviceName={serviceName}
          currency={currency}
          tenantId={tenantId}
          canUpdate={can.update}
          canBill={can.bill}
          canViewInvoices={can.viewInvoices}
          canRefund={can.refund}
          canUseMemberships={can.useMemberships}
          onBill={(useMemberships) => bill.mutateAsync({ appointment: opened, useMemberships })}
          onStatus={(status, reason, refundInFull) =>
            changeStatus.mutateAsync({ appointment: opened, status, reason, refundInFull })
          }
          onMove={(m) =>
            reschedule.mutateAsync({ ...m, appointment: opened, queryKey, via: "form" })
          }
          onClose={() => setOpenId(undefined)}
        />
      )}
    </div>
  );
}
