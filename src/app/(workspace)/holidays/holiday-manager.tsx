"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import type { ActionResult } from "@/lib/http/action-result";
import { describeHolidayHours, type Holiday } from "@/modules/appointments";

import { createHolidayAction, deleteHolidayAction, updateHolidayAction } from "./actions";

const DATE = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const dayLabel = (date: string) => DATE.format(new Date(`${date}T00:00:00Z`));

interface Form {
  date: string;
  name: string;
  /** "" = every branch. */
  branchId: string;
  partDay: boolean;
  start: string;
  end: string;
}

const blank = (date: string): Form => ({
  date,
  name: "",
  branchId: "",
  partDay: false,
  start: "",
  end: "",
});

function problemsOf(result: Extract<ActionResult, { ok: false }>): string {
  const issues = result.error.issues ?? [];
  return issues.length > 0 ? issues.map((i) => i.message).join(" ") : result.error.message;
}

/** Holidays list with an add / edit form (Task 7.2). */
export function HolidayManager({
  holidays,
  branches,
  allowEveryBranch,
  today,
  canManage,
}: {
  holidays: Holiday[];
  branches: { id: string; name: string }[];
  /** The caller may add business-wide days (all branches). */
  allowEveryBranch: boolean;
  today: string;
  canManage: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(() => ({
    ...blank(today),
    branchId: allowEveryBranch ? "" : (branches[0]?.id ?? ""),
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  const reset = () => {
    setEditing(null);
    setProblem(null);
    setForm({ ...blank(today), branchId: allowEveryBranch ? "" : (branches[0]?.id ?? "") });
  };
  const edit = (h: Holiday) => {
    setEditing(h.id);
    setProblem(null);
    setForm({
      date: h.date,
      name: h.name,
      branchId: h.branchId ?? "",
      partDay: !h.isFullDay,
      start: h.start ?? "",
      end: h.end ?? "",
    });
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    const values = {
      date: form.date,
      name: form.name,
      branchId: form.branchId || null,
      isFullDay: !form.partDay,
      start: form.partDay ? form.start : null,
      end: form.partDay ? form.end : null,
    };
    startTransition(async () => {
      const result = editing
        ? await updateHolidayAction(editing, values)
        : await createHolidayAction(values);
      if (!result.ok) {
        setProblem(problemsOf(result));
        return;
      }
      toast.success(editing ? "Holiday updated." : "Holiday added.");
      reset();
    });
  };
  const remove = (h: Holiday) =>
    startTransition(async () => {
      const result = await deleteHolidayAction(h.id);
      if (result.ok) {
        toast.success("Holiday removed.");
        if (editing === h.id) reset();
      } else toast.error(result.error.message);
    });

  return (
    <div className="flex flex-col gap-6">
      {canManage && (
        <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">{editing ? "Edit holiday" : "Add a holiday"}</h2>
          <div className="flex flex-wrap gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="holiday-date">Date</Label>
              <Input
                id="holiday-date"
                type="date"
                required
                value={form.date}
                onChange={(e) => set({ date: e.target.value })}
              />
            </div>
            <div className="flex min-w-56 flex-1 flex-col gap-1">
              <Label htmlFor="holiday-name">Name</Label>
              <Input
                id="holiday-name"
                required
                maxLength={100}
                placeholder="Diwali"
                value={form.name}
                onChange={(e) => set({ name: e.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="holiday-branch">Where</Label>
              <NativeSelect
                id="holiday-branch"

                value={form.branchId}
                onChange={(e) => set({ branchId: e.target.value })}
              >
                {allowEveryBranch && <NativeSelectOption value="">Every branch</NativeSelectOption>}
                {branches.map((b) => (
                  <NativeSelectOption key={b.id} value={b.id}>
                    {b.name}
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
            Closed only part of the day
          </label>
          {form.partDay && (
            <div className="flex flex-wrap gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="holiday-start">Closed from</Label>
                <Input
                  id="holiday-start"
                  type="time"
                  required
                  value={form.start}
                  onChange={(e) => set({ start: e.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="holiday-end">Until</Label>
                <Input
                  id="holiday-end"
                  type="time"
                  required
                  value={form.end}
                  onChange={(e) => set({ end: e.target.value })}
                />
              </div>
            </div>
          )}
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : editing ? "Save holiday" : "Add holiday"}
            </Button>
            {editing && (
              <Button type="button" variant="ghost" onClick={reset}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}

      {holidays.length === 0 ? (
        <EmptyState>No holidays this year yet.</EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Date</TableHead>
              <TableHead scope="col">Holiday</TableHead>
              <TableHead scope="col">Where</TableHead>
              <TableHead scope="col">Hours</TableHead>
              {canManage && (
                <TableHead scope="col">
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {holidays.map((h) => (
              <TableRow key={h.id} className={h.date < today ? "text-muted-foreground" : ""}>
                <TableCell className="whitespace-nowrap">{dayLabel(h.date)}</TableCell>
                <TableCell className="font-medium">{h.name}</TableCell>
                <TableCell>
                  {h.branchId ? (branchName.get(h.branchId) ?? "A branch") : "Every branch"}
                </TableCell>
                <TableCell>{describeHolidayHours(h)}</TableCell>
                {canManage && (
                  <TableCell className="text-right whitespace-nowrap">
                    <Button size="sm" variant="ghost" onClick={() => edit(h)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      aria-label={`Remove ${h.name}`}
                      onClick={() => remove(h)}
                    >
                      Remove
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
