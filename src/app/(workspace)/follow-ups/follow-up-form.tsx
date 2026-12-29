"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/http/action-result";
import { fromLocal, toLocal } from "@/modules/appointments";
import { FOLLOW_UP_NOTE_MAX_LENGTH, type FollowUp, type FollowUpAssignee } from "@/modules/crm";

import { createFollowUpAction, updateFollowUpAction } from "./actions";

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const minutesOf = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

/** Adds a follow-up for a customer, or edits one. Times are the business's, not the browser's. */
export function FollowUpForm({
  customerId,
  followUp = null,
  assignees,
  me,
  timeZone,
  onDone,
}: {
  customerId: string;
  followUp?: FollowUp | null;
  assignees: FollowUpAssignee[];
  /** The caller's membership id: who a new one is for unless changed. */
  me: string;
  timeZone: string;
  onDone: () => void;
}) {
  const due = followUp && toLocal(followUp.dueAt, timeZone);
  const [note, setNote] = useState(followUp?.note ?? "");
  const [date, setDate] = useState(due?.date ?? "");
  const [time, setTime] = useState(due ? clock(due.minutes) : "10:00");
  const [assignedTo, setAssignedTo] = useState(followUp?.assignedTo ?? me);
  const [error, setError] = useState<Extract<ActionResult, { ok: false }>["error"] | null>(null);
  const [pending, startTransition] = useTransition();
  const issue = (path: string) => error?.issues?.find((i) => i.path === path)?.message;

  // Someone who left stays shown until it is given to somebody else.
  const people =
    followUp && !assignees.some((a) => a.id === followUp.assignedTo)
      ? [{ id: followUp.assignedTo, name: followUp.assigneeName }, ...assignees]
      : assignees;

  const save = () =>
    startTransition(async () => {
      setError(null);
      const values = {
        note,
        dueAt: date && time ? fromLocal(date, minutesOf(time), timeZone).toISOString() : "",
        // Unchanged, it isn't sent: it may be someone who can't be chosen any more.
        ...(followUp?.assignedTo === assignedTo ? {} : { assignedTo }),
      };
      const result = followUp
        ? await updateFollowUpAction(followUp.id, values)
        : await createFollowUpAction({ customerId, ...values });
      if (!result.ok) return setError(result.error);
      toast.success(followUp ? "Follow-up saved." : "Follow-up added.");
      onDone();
    });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex flex-col gap-3 rounded-xl border bg-card p-3"
    >
      <FormError message={error && !error.issues?.length ? error.message : undefined} />
      <FormField
        label="What to do"
        value={note}
        maxLength={FOLLOW_UP_NOTE_MAX_LENGTH}
        placeholder="Call about the bridal package"
        error={issue("note")}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField
          label="Date"
          type="date"
          value={date}
          error={issue("dueAt")}
          onChange={(e) => setDate(e.target.value)}
        />
        <FormField
          label="Time"
          type="time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
        />
        <SelectField
          label="Who"
          value={assignedTo}
          options={people.map((p) => ({
            value: p.id,
            label: p.id === me ? `${p.name} (you)` : p.name,
          }))}
          error={issue("assignedTo")}
          onChange={(e) => setAssignedTo(e.target.value)}
        />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving…" : followUp ? "Save" : "Add follow-up"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
