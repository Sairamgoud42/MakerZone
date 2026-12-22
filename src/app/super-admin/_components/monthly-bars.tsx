"use client";

import { useState } from "react";

export interface MonthlyPoint {
  /** "YYYY-MM" */
  month: string;
  value: number;
  /** The value as shown, e.g. "₹12,400". */
  display: string;
}

const monthFormat = new Intl.DateTimeFormat("en-IN", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
/** "2026-12" → "Dec 2026". */
export const monthLabel = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`));

/**
 * One value per month, one series (dataviz: magnitude over time → bars; one
 * series → no legend, the title names it), as SignupsChart: thin bars with
 * 4 px rounded ends on the baseline and a 2 px gap, a whole-column hit target
 * with the value on hover, and a table for screen readers. A month below zero
 * (more credited than invoiced) draws no bar; its value is in the readout.
 */
export function MonthlyBars({
  title,
  points,
  summary,
}: {
  title: string;
  points: MonthlyPoint[];
  /** Shown when nothing is hovered. */
  summary: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...points.map((p) => p.value));
  const hovered = active === null ? null : points[active];

  return (
    <figure className="flex flex-col gap-2 rounded-lg border bg-card p-4">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {hovered ? `${monthLabel(hovered.month)}: ${hovered.display}` : summary}
        </span>
      </figcaption>

      <div
        className="flex h-36 items-end gap-0.5 border-b border-border"
        onMouseLeave={() => setActive(null)}
        aria-hidden
      >
        {points.map((point, index) => (
          <div
            key={point.month}
            className="flex h-full flex-1 items-end"
            onMouseEnter={() => setActive(index)}
          >
            <div
              className={`w-full rounded-t-[4px] bg-primary transition-opacity ${
                active !== null && active !== index ? "opacity-40" : ""
              }`}
              style={{
                height: point.value <= 0 ? 0 : `${Math.max(4, (point.value / max) * 100)}%`,
              }}
            />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground" aria-hidden>
        <span>{points[0] && monthLabel(points[0].month)}</span>
        <span>{points.at(-1) && monthLabel(points.at(-1)!.month)}</span>
      </div>

      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Value</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.month}>
              <td>{monthLabel(point.month)}</td>
              <td>{point.display}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
