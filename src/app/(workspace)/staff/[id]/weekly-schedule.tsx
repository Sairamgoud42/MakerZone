"use client";

import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { DAY_LABEL } from "@/app/_components/working-hours-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/http/action-result";
import {
  scheduleSchema,
  shiftsFromBranchHours,
  type Schedule,
  type ScheduleInput,
} from "@/modules/appointments";
import { WEEKDAYS, type Weekday, type WorkingHours } from "@/modules/tenants";

export interface ScheduleBranch {
  id: string;
  name: string;
  /** Opening hours, to start from. */
  hours: WorkingHours;
}

interface Row {
  key: string;
  weekday: Weekday;
  start: string;
  end: string;
}
type ShiftRow = Row & { branchId: string };

/**
 * The weekly schedule (Task 7.2): per weekday, the shifts (and the branch
 * when the person works at more than one) and recurring breaks. Give it a
 * `key` that changes with `initial`, so a save starts afresh.
 */
export function WeeklySchedule({
  branches,
  initial,
  disabled,
  onSave,
}: {
  branches: ScheduleBranch[];
  initial: Schedule;
  disabled: boolean;
  onSave: (schedule: ScheduleInput) => Promise<ActionResult>;
}) {
  const counter = useRef(0);
  const nextKey = () => `n${++counter.current}`;
  const [shifts, setShifts] = useState<ShiftRow[]>(() =>
    initial.hours.map((h, i) => ({ ...h, key: `h${i}` })),
  );
  const [breaks, setBreaks] = useState<Row[]>(() =>
    initial.breaks.map((b, i) => ({ ...b, key: `b${i}` })),
  );
  const [changed, setChanged] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();
  const multiBranch = branches.length > 1;

  const edit = <T extends Row>(set: (fn: (rows: T[]) => T[]) => void, fn: (rows: T[]) => T[]) => {
    set(fn);
    setChanged(true);
  };
  const patch = <T extends Row>(
    set: (fn: (rows: T[]) => T[]) => void,
    key: string,
    p: Partial<T>,
  ) => edit(set, (rows) => rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const remove = <T extends Row>(set: (fn: (rows: T[]) => T[]) => void, key: string) =>
    edit(set, (rows) => rows.filter((r) => r.key !== key));

  const addShift = (weekday: Weekday) => {
    const branch = branches[0];
    const open = branch?.hours[weekday]?.[0];
    edit(setShifts, (rows) => [
      ...rows,
      {
        key: nextKey(),
        weekday,
        branchId: branch?.id ?? "",
        start: open?.open ?? "10:00",
        end: open?.close ?? "19:00",
      },
    ]);
  };
  const addBreak = (weekday: Weekday) =>
    edit(setBreaks, (rows) => [...rows, { key: nextKey(), weekday, start: "13:00", end: "14:00" }]);
  const applyBranchHours = (branch: ScheduleBranch) =>
    edit(setShifts, () =>
      shiftsFromBranchHours(branch.id, branch.hours).map((s) => ({ ...s, key: nextKey() })),
    );

  const save = () => {
    const values: ScheduleInput = {
      hours: shifts.map(({ weekday, branchId, start, end }) => ({ weekday, branchId, start, end })),
      breaks: breaks.map(({ weekday, start, end }) => ({ weekday, start, end })),
    };
    const parsed = scheduleSchema.safeParse(values);
    if (!parsed.success) {
      setProblems(
        parsed.error.issues.map((issue) => {
          const [list, index] = issue.path as ["hours" | "breaks", number];
          const row = list === "hours" ? shifts[index] : breaks[index];
          return row
            ? `${DAY_LABEL[row.weekday]} ${list === "hours" ? "shift" : "break"}: ${issue.message}`
            : issue.message;
        }),
      );
      return;
    }
    setProblems([]);
    startTransition(async () => {
      const result = await onSave(parsed.data);
      if (!result.ok) {
        setProblems([result.error.message]);
        return;
      }
      toast.success("Working hours saved.");
    });
  };

  if (branches.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Add a branch to their profile before setting working hours.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {!disabled && (
        <div className="flex flex-wrap gap-2">
          {branches.map((b) => (
            <Button
              key={b.id}
              type="button"
              variant="outline"
              size="sm"
              disabled={Object.keys(b.hours).length === 0}
              onClick={() => applyBranchHours(b)}
            >
              Use {multiBranch ? `${b.name} ` : "branch "}opening hours
            </Button>
          ))}
        </div>
      )}
      <div className="divide-y rounded-xl border bg-card">
        {WEEKDAYS.map((day) => {
          const dayShifts = shifts.filter((s) => s.weekday === day);
          const dayBreaks = breaks.filter((b) => b.weekday === day);
          return (
            <div key={day} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start">
              <div className="w-28 pt-1.5 text-sm font-medium">{DAY_LABEL[day]}</div>
              <div className="flex flex-1 flex-col gap-2">
                {dayShifts.length === 0 && (
                  <span className="pt-1.5 text-sm text-muted-foreground">Off</span>
                )}
                {dayShifts.map((s, i) => (
                  <div key={s.key} className="flex flex-wrap items-center gap-2">
                    <TimeSpan
                      label={`${DAY_LABEL[day]} shift ${i + 1}`}
                      start={s.start}
                      end={s.end}
                      disabled={disabled}
                      onChange={(p) => patch(setShifts, s.key, p)}
                    />
                    {multiBranch ? (
                      <NativeSelect
                        aria-label={`${DAY_LABEL[day]} shift ${i + 1} branch`}

                        value={s.branchId}
                        disabled={disabled}
                        onChange={(e) => patch(setShifts, s.key, { branchId: e.target.value })}
                      >
                        {branches.map((b) => (
                          <NativeSelectOption key={b.id} value={b.id}>
                            at {b.name}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    ) : null}
                    {!disabled && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${DAY_LABEL[day]} shift ${i + 1}`}
                        onClick={() => remove(setShifts, s.key)}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                ))}
                {dayBreaks.map((b, i) => (
                  <div key={b.key} className="flex flex-wrap items-center gap-2">
                    <span className="w-12 text-sm text-muted-foreground">Break</span>
                    <TimeSpan
                      label={`${DAY_LABEL[day]} break ${i + 1}`}
                      start={b.start}
                      end={b.end}
                      disabled={disabled}
                      onChange={(p) => patch(setBreaks, b.key, p)}
                    />
                    {!disabled && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ${DAY_LABEL[day]} break ${i + 1}`}
                        onClick={() => remove(setBreaks, b.key)}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                ))}
                {!disabled && (
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto px-0"
                      disabled={dayShifts.length >= 4}
                      onClick={() => addShift(day)}
                    >
                      + Hours
                    </Button>
                    {dayShifts.length > 0 && (
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto px-0"
                        disabled={dayBreaks.length >= 4}
                        onClick={() => addBreak(day)}
                      >
                        + Break
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {problems.length > 0 && (
        <ul role="alert" className="list-disc pl-5 text-sm text-destructive">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {!disabled && (
        <div>
          <Button type="button" disabled={pending || !changed} onClick={save}>
            {pending ? "Saving…" : "Save working hours"}
          </Button>
        </div>
      )}
    </div>
  );
}

function TimeSpan({
  label,
  start,
  end,
  disabled,
  onChange,
}: {
  label: string;
  start: string;
  end: string;
  disabled: boolean;
  onChange: (patch: { start?: string; end?: string }) => void;
}) {
  return (
    <>
      <Input
        type="time"
        aria-label={`${label} starts`}
        className="h-8 w-28"
        value={start}
        disabled={disabled}
        onChange={(e) => onChange({ start: e.target.value })}
      />
      <span className="text-sm text-muted-foreground">to</span>
      <Input
        type="time"
        aria-label={`${label} ends`}
        className="h-8 w-28"
        value={end}
        disabled={disabled}
        onChange={(e) => onChange({ end: e.target.value })}
      />
    </>
  );
}
