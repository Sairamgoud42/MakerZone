"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/http/action-result";
import {
  LEAVE_TYPES,
  LEAVE_TYPE_LABEL,
  type LeaveStatus,
  type LeaveStatusInput,
  type LeaveType,
  type OneOffBreak,
} from "@/modules/appointments";

import { LeaveList, type LeaveItem } from "../leave-list";

const DATE = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const dayLabel = (date: string) => DATE.format(new Date(`${date}T00:00:00Z`));

/** Problems of a failed action: field issues if any, else the message. */
function problemsOf(result: Extract<ActionResult<unknown>, { ok: false }>): string {
  const issues = result.error.issues ?? [];
  return issues.length > 0 ? issues.map((i) => i.message).join(" ") : result.error.message;
}

/**
 * Leave and blocked time for one staff member (Task 7.2). Leave recorded by
 * someone who can approve it is approved at once; otherwise it waits.
 */
export function TimeOff({
  staffId,
  today,
  showLeave,
  leave,
  breaks,
  canRequest,
  canApprove,
  canEditBreaks,
  requestLeave,
  setLeaveStatus,
  addBreak,
  removeBreak,
}: {
  staffId: string;
  /** Today in the business's time zone, "2026-12-05". */
  today: string;
  /** May see this person's leave (core.staff_leave.view). */
  showLeave: boolean;
  leave: LeaveItem[];
  breaks: OneOffBreak[];
  canRequest: boolean;
  /** Recording leave approves it at once. */
  canApprove: boolean;
  canEditBreaks: boolean;
  requestLeave: (staffId: string, values: unknown) => Promise<ActionResult<LeaveStatus>>;
  setLeaveStatus: (
    staffId: string,
    leaveId: string,
    values: LeaveStatusInput,
  ) => Promise<ActionResult>;
  addBreak: (staffId: string, values: unknown) => Promise<ActionResult>;
  removeBreak: (staffId: string, breakId: string) => Promise<ActionResult>;
}) {
  return (
    <div className="flex flex-col gap-6">
      {showLeave && (
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">Leave</h3>
          <LeaveList items={leave} empty="No upcoming leave." onSetStatus={setLeaveStatus} />
          {canRequest && (
            <LeaveForm
              staffId={staffId}
              today={today}
              canApprove={canApprove}
              requestLeave={requestLeave}
            />
          )}
        </section>
      )}
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">Blocked time</h3>
        <p className="text-sm text-muted-foreground">
          Hours on a single day when they can&apos;t be booked: training, an errand.
        </p>
        <BlockedTimes
          staffId={staffId}
          today={today}
          breaks={breaks}
          canEdit={canEditBreaks}
          addBreak={addBreak}
          removeBreak={removeBreak}
        />
      </section>
    </div>
  );
}

function LeaveForm({
  staffId,
  today,
  canApprove,
  requestLeave,
}: {
  staffId: string;
  today: string;
  canApprove: boolean;
  requestLeave: (staffId: string, values: unknown) => Promise<ActionResult<LeaveStatus>>;
}) {
  const blank = {
    startDate: today,
    endDate: today,
    partDay: false,
    startTime: "",
    endTime: "",
    leaveType: "casual" as LeaveType,
    note: "",
  };
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  if (!open) {
    return (
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
          {canApprove ? "Add leave" : "Request leave"}
        </Button>
      </div>
    );
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    startTransition(async () => {
      const result = await requestLeave(staffId, {
        startDate: form.startDate,
        endDate: form.endDate,
        startTime: form.partDay ? form.startTime : "",
        endTime: form.partDay ? form.endTime : "",
        leaveType: form.leaveType,
        note: form.note,
      });
      if (!result.ok) {
        setProblem(problemsOf(result));
        return;
      }
      toast.success(result.data === "approved" ? "Leave recorded." : "Leave requested.");
      setForm(blank);
      setOpen(false);
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="leave-start">First day</Label>
          <Input
            id="leave-start"
            type="date"
            required
            value={form.startDate}
            onChange={(e) =>
              set({
                startDate: e.target.value,
                endDate: form.endDate < e.target.value ? e.target.value : form.endDate,
              })
            }
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="leave-end">Last day</Label>
          <Input
            id="leave-end"
            type="date"
            required
            min={form.startDate}
            value={form.endDate}
            onChange={(e) => set({ endDate: e.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="leave-type">Type</Label>
          <NativeSelect
            id="leave-type"

            value={form.leaveType}
            onChange={(e) => set({ leaveType: e.target.value as LeaveType })}
          >
            {LEAVE_TYPES.map((t) => (
              <NativeSelectOption key={t} value={t}>
                {LEAVE_TYPE_LABEL[t]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={form.partDay}
          onChange={(e) => set({ partDay: e.target.checked })}
        />
        Part of a day
      </label>
      {form.partDay && (
        <div className="flex flex-wrap gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="leave-from">From (first day)</Label>
            <Input
              id="leave-from"
              type="time"
              value={form.startTime}
              onChange={(e) => set({ startTime: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="leave-until">Until (last day)</Label>
            <Input
              id="leave-until"
              type="time"
              value={form.endTime}
              onChange={(e) => set({ endTime: e.target.value })}
            />
          </div>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor="leave-note">Note (optional)</Label>
        <Input
          id="leave-note"
          maxLength={500}
          value={form.note}
          onChange={(e) => set({ note: e.target.value })}
        />
      </div>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : canApprove ? "Add leave" : "Send request"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function BlockedTimes({
  staffId,
  today,
  breaks,
  canEdit,
  addBreak,
  removeBreak,
}: {
  staffId: string;
  today: string;
  breaks: OneOffBreak[];
  canEdit: boolean;
  addBreak: (staffId: string, values: unknown) => Promise<ActionResult>;
  removeBreak: (staffId: string, breakId: string) => Promise<ActionResult>;
}) {
  const blank = { date: today, start: "", end: "", reason: "" };
  const [form, setForm] = useState(blank);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    startTransition(async () => {
      const result = await addBreak(staffId, form);
      if (!result.ok) {
        setProblem(problemsOf(result));
        return;
      }
      toast.success("Time blocked.");
      setForm(blank);
    });
  };
  const remove = (id: string) =>
    startTransition(async () => {
      const result = await removeBreak(staffId, id);
      if (result.ok) toast.success("Blocked time removed.");
      else toast.error(result.error.message);
    });

  return (
    <div className="flex flex-col gap-3">
      {breaks.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing blocked.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {breaks.map((b) => (
            <li
              key={b.id}
              className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
            >
              <span>
                <span className="font-medium">{dayLabel(b.date)}</span>, {b.start}–{b.end}
                {b.reason ? <span className="text-muted-foreground"> · {b.reason}</span> : null}
              </span>
              {canEdit && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  aria-label={`Remove blocked time on ${dayLabel(b.date)}`}
                  onClick={() => remove(b.id)}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form onSubmit={add} className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="block-date">Date</Label>
            <Input
              id="block-date"
              type="date"
              required
              min={today}
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="block-start">From</Label>
            <Input
              id="block-start"
              type="time"
              required
              value={form.start}
              onChange={(e) => setForm({ ...form, start: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="block-end">To</Label>
            <Input
              id="block-end"
              type="time"
              required
              value={form.end}
              onChange={(e) => setForm({ ...form, end: e.target.value })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="block-reason">Reason (optional)</Label>
            <Input
              id="block-reason"
              maxLength={200}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            />
          </div>
          <Button type="submit" variant="outline" disabled={pending}>
            Block time
          </Button>
          {problem && (
            <p role="alert" className="w-full text-sm text-destructive">
              {problem}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
