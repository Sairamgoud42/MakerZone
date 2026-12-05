"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/http/action-result";

export interface LinkRow {
  id: string;
  label: string;
  detail?: string;
  /** What applies without an override (shown as placeholders). */
  defaultDuration: number;
  defaultPrice: number;
  /** This person can't change it (e.g. staff of another branch); saved as it is. */
  locked?: boolean;
}

export interface LinkValue {
  id: string;
  durationOverride: number | null;
  priceOverride: number | null;
}

/** What is sent: blank overrides as "" (the schema turns them into null). */
export interface LinkDraft {
  id: string;
  durationOverride: string;
  priceOverride: string;
}

interface Cell {
  on: boolean;
  duration: string;
  price: string;
}

const money = (n: number, currency: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(
    n,
  );

/**
 * Who does what (Task 7.1): tick the rows that apply, and give a duration or
 * price only where it differs from the service's own. Give it a `key` that
 * changes with `initial`, so a save (which refreshes the page) starts afresh.
 */
export function LinkTable({
  rows,
  initial,
  currency,
  disabled,
  noun,
  onSave,
}: {
  rows: LinkRow[];
  initial: LinkValue[];
  currency: string;
  disabled: boolean;
  /** "services" / "staff": for the summary and the empty state. */
  noun: string;
  onSave: (drafts: LinkDraft[]) => Promise<ActionResult>;
}) {
  const start = useMemo(() => {
    const byId = new Map(initial.map((v) => [v.id, v]));
    return new Map<string, Cell>(
      rows.map((r) => {
        const v = byId.get(r.id);
        return [
          r.id,
          {
            on: Boolean(v),
            duration: v?.durationOverride?.toString() ?? "",
            price: v?.priceOverride?.toString() ?? "",
          },
        ];
      }),
    );
  }, [rows, initial]);
  const [cells, setCells] = useState(start);
  const [filter, setFilter] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const set = (id: string, patch: Partial<Cell>) =>
    setCells((current) => new Map(current).set(id, { ...current.get(id)!, ...patch }));
  const changed = [...cells].some(([id, c]) => {
    const s = start.get(id)!;
    return c.on !== s.on || (c.on && (c.duration !== s.duration || c.price !== s.price));
  });
  const chosen = [...cells.values()].filter((c) => c.on).length;
  const term = filter.trim().toLowerCase();
  const shown = rows.filter(
    (r) => !term || r.label.toLowerCase().includes(term) || r.detail?.toLowerCase().includes(term),
  );

  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">No {noun} yet.</p>;
  }

  const save = () =>
    startTransition(async () => {
      setProblem(null);
      const drafts = rows
        .filter((r) => cells.get(r.id)!.on)
        .map((r) => {
          const c = cells.get(r.id)!;
          return { id: r.id, durationOverride: c.duration, priceOverride: c.price };
        });
      const result = await onSave(drafts);
      if (!result.ok) {
        // Issue paths are "services.3.priceOverride": name the row.
        const named = (result.error.issues ?? []).map((issue) => {
          const draft = drafts[Number(issue.path.split(".")[1])];
          const row = draft && rows.find((r) => r.id === draft.id);
          return row ? `${row.label}: ${issue.message}` : issue.message;
        });
        setProblem(named.length > 0 ? named.join(" ") : result.error.message);
        return;
      }
      toast.success("Saved.");
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground">
          {chosen} of {rows.length} {noun}
        </span>
        {rows.length > 10 && (
          <Input
            type="search"
            aria-label={`Filter ${noun}`}
            placeholder="Filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="h-8 w-48"
          />
        )}
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Does it
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Own duration
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Own price
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((r) => {
              const c = cells.get(r.id)!;
              const locked = disabled || r.locked;
              return (
                <tr key={r.id} className={c.on ? "" : "text-muted-foreground"}>
                  <td className="px-3 py-2">
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={c.on}
                        disabled={locked}
                        onChange={(e) => set(r.id, { on: e.target.checked })}
                        className="mt-0.5 size-4"
                      />
                      <span className="flex flex-col">
                        <span className={c.on ? "font-medium text-foreground" : ""}>{r.label}</span>
                        {(r.detail || r.locked) && (
                          <span className="text-xs text-muted-foreground">
                            {[
                              r.detail,
                              r.locked ? "another branch: an admin can change this" : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                      </span>
                    </label>
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      aria-label={`${r.label}: own duration in minutes`}
                      inputMode="numeric"
                      placeholder={`${r.defaultDuration} min`}
                      value={c.duration}
                      disabled={locked || !c.on}
                      onChange={(e) => set(r.id, { duration: e.target.value })}
                      className="h-8 w-24"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      aria-label={`${r.label}: own price`}
                      inputMode="decimal"
                      placeholder={money(r.defaultPrice, currency)}
                      value={c.price}
                      disabled={locked || !c.on}
                      onChange={(e) => set(r.id, { price: e.target.value })}
                      className="h-8 w-28"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Leave the duration and price blank to use the service&apos;s own (and each branch&apos;s
        price).
      </p>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      {!disabled && (
        <div>
          <Button type="button" disabled={pending || !changed} onClick={save}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      )}
    </div>
  );
}
