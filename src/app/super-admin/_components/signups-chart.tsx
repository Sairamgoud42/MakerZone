"use client";

import { useState } from "react";

const dayFormat = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const label = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`));

/**
 * Daily sign-ups, one series (dataviz: magnitude over time → bars; one series →
 * no legend, the title names it). Thin bars with 4 px rounded ends on the
 * baseline and a 2 px gap; a whole-column hit target with a tooltip; a table
 * for screen readers.
 */
export function SignupsChart({ days }: { days: { date: string; count: number }[] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...days.map((d) => d.count));
  const hovered = active === null ? null : days[active];

  return (
    <figure className="flex flex-col gap-2 rounded-xl border bg-card p-4 shadow-xs">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">New businesses per day</span>
        <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {hovered
            ? `${label(hovered.date)}: ${hovered.count} sign-up${hovered.count === 1 ? "" : "s"}`
            : `Last ${days.length} days · peak ${max}`}
        </span>
      </figcaption>

      <div
        className="flex h-28 items-end gap-0.5 border-b border-border"
        onMouseLeave={() => setActive(null)}
        aria-hidden
      >
        {days.map((day, index) => (
          <div
            key={day.date}
            className="flex h-full flex-1 items-end"
            onMouseEnter={() => setActive(index)}
          >
            <div
              className={`w-full rounded-t-[4px] bg-primary transition-opacity ${
                active !== null && active !== index ? "opacity-40" : ""
              }`}
              style={{ height: day.count === 0 ? 0 : `${Math.max(4, (day.count / max) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground" aria-hidden>
        <span>{days[0] && label(days[0].date)}</span>
        <span>{days.at(-1) && label(days.at(-1)!.date)}</span>
      </div>

      <table className="sr-only">
        <caption>New businesses per day</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Sign-ups</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.date}>
              <td>{label(day.date)}</td>
              <td>{day.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
