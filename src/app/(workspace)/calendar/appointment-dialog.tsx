"use client";

import { useMutation } from "@tanstack/react-query";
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
import {
  APPOINTMENT_STATUS_LABEL,
  appointmentTotal,
  dayLabel,
  fromLocal,
  labelMinutes,
  minutesLabel,
  toLocal,
  type Appointment,
} from "@/modules/appointments";
import { formatMoney } from "@/modules/core";

import { SELECT } from "./booking-dialog";
import { problem } from "./problem";
import type { CalendarBranch, CalendarStaff } from "./types";

export interface MoveRequest {
  startAt: string;
  lineId?: string;
  staffId?: string;
}

interface Props {
  appointment: Appointment;
  branch: CalendarBranch;
  /** Who takes bookings at the branch. */
  staff: CalendarStaff[];
  staffName: (id: string) => string;
  serviceName: (id: string) => string;
  currency: string;
  canMove: boolean;
  onMove: (move: MoveRequest) => Promise<unknown>;
  onClose: () => void;
}

/** An appointment's details, and a form to move it (the keyboard way to drag). */
export function AppointmentDialog({
  appointment: a,
  branch,
  staff,
  staffName,
  serviceName,
  currency,
  canMove,
  onMove,
  onClose,
}: Props) {
  const tz = branch.timeZone;
  const start = toLocal(a.startAt, tz);
  const end = toLocal(a.endAt, tz);
  const movable = canMove && (a.status === "booked" || a.status === "confirmed");

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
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
            {a.rescheduleCount > 0 && (
              <p>
                Moved {a.rescheduleCount} time{a.rescheduleCount === 1 ? "" : "s"}.
              </p>
            )}
          </div>
        )}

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
