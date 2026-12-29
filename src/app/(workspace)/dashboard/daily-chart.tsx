"use client";

/**
 * Invoiced each day (Task 8.2): one series of columns, each its own hover
 * and focus target, with the same figures as a table.
 */
import { useId, useState, type KeyboardEvent } from "react";

import { formatMoney } from "@/modules/core";
import type { DashboardDay } from "@/modules/reporting";

const dayLabel = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const weekday = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
const asDate = (date: string) => new Date(`${date}T00:00:00Z`);
/** "Sun, 6 Dec 2026" (en-IN alone puts a comma before the year). */
const fullDay = (date: string) => {
  const d = asDate(date);
  return `${weekday.format(d)}, ${dayLabel.format(d)} ${d.getUTCFullYear()}`;
};

/** Round steps from 0 that reach `max`: about four of them. */
export function niceTicks(max: number, intervals = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / intervals;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
}

/** In full under 10,000 (2,500); compact on an axis that reaches it (25K, 2.5L). */
function tickFormatter(top: number) {
  const format = new Intl.NumberFormat(
    "en-IN",
    top < 10_000 ? {} : { notation: "compact", maximumFractionDigits: 1 },
  );
  return (value: number) => format.format(value);
}

export function DailyChart({ days, currency }: { days: DashboardDay[]; currency: string }) {
  const titleId = useId();
  const [active, setActive] = useState<number | null>(null);
  // The column that takes focus from Tab: the last one touched, else the latest.
  const [current, setCurrent] = useState(days.length - 1);

  const max = Math.max(0, ...days.map((d) => d.invoiced));
  const ticks = niceTicks(max);
  const top = ticks.at(-1) || 1;
  const tick = tickFormatter(top);
  const share = (value: number) => (value / top) * 100;

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const next =
      event.key === "ArrowRight"
        ? Math.min(current + 1, days.length - 1)
        : event.key === "ArrowLeft"
          ? Math.max(current - 1, 0)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? days.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    setCurrent(next);
    setActive(next);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
  };

  const shown = active === null ? null : days[active];
  // Centred over its column, but kept inside the card at either end.
  const anchor =
    active === 0
      ? "translate-x-0"
      : active === days.length - 1
        ? "-translate-x-full"
        : "-translate-x-1/2";

  return (
    <figure
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs"
    >
      <figcaption id={titleId} className="text-sm font-medium">
        Invoiced each day
      </figcaption>

      {max === 0 ? (
        <p className="text-sm text-muted-foreground">No invoices in this period.</p>
      ) : (
        <div className="flex flex-col gap-1">
          <div className="relative h-40">
            {/* Hairline gridlines with their values; the baseline is the axis. */}
            {ticks.map((t) => (
              <div
                key={t}
                aria-hidden
                className={`absolute right-0 left-12 border-t ${t === 0 ? "border-viz-axis" : "border-viz-grid"}`}
                style={{ bottom: `${share(t)}%` }}
              >
                <span className="absolute -left-12 w-10 -translate-y-1/2 text-right text-xs text-muted-foreground tabular-nums">
                  {tick(t)}
                </span>
              </div>
            ))}

            <div
              role="group"
              aria-label="Invoiced each day"
              onKeyDown={move}
              className="absolute inset-y-0 right-0 left-12 flex items-end gap-[2px]"
            >
              {days.map((d, i) => (
                <button
                  key={d.date}
                  type="button"
                  tabIndex={i === current ? 0 : -1}
                  aria-label={`${fullDay(d.date)}: ${formatMoney(d.invoiced, currency)} invoiced`}
                  onPointerEnter={() => setActive(i)}
                  onPointerLeave={() => setActive(null)}
                  onFocus={() => {
                    setCurrent(i);
                    setActive(i);
                  }}
                  onBlur={() => setActive(null)}
                  className="group flex h-full min-w-0 flex-1 items-end justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <span
                    className={`block w-full max-w-6 rounded-t-[4px] bg-viz-1 transition-[filter] ${active === i ? "brightness-110" : ""}`}
                    style={{ height: `${share(d.invoiced)}%` }}
                  />
                </button>
              ))}
            </div>

            {shown && (
              <div
                aria-hidden
                className={`pointer-events-none absolute z-10 flex -translate-y-full flex-col rounded-md border bg-popover px-2 py-1 text-xs shadow-sm ${anchor}`}
                style={{
                  left: `calc(3rem + (100% - 3rem) * ${(active! + 0.5) / days.length})`,
                  bottom: `calc(${share(shown.invoiced)}% + 6px)`,
                }}
              >
                <span className="font-semibold">{formatMoney(shown.invoiced, currency)}</span>
                <span className="text-muted-foreground">{fullDay(shown.date)}</span>
              </div>
            )}
          </div>
          <div aria-hidden className="flex justify-between pl-12 text-xs text-muted-foreground">
            <span>{dayLabel.format(asDate(days[0]!.date))}</span>
            <span>{dayLabel.format(asDate(days.at(-1)!.date))}</span>
          </div>
        </div>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Show as a table</summary>
        <table className="mt-2 w-full text-left">
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 font-normal">
                Day
              </th>
              <th scope="col" className="py-1 text-right font-normal">
                Invoiced
              </th>
              <th scope="col" className="py-1 text-right font-normal">
                Collected
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {days.map((d) => (
              <tr key={d.date} className="border-t">
                <th scope="row" className="py-1 font-normal">
                  {fullDay(d.date)}
                </th>
                <td className="py-1 text-right">{formatMoney(d.invoiced, currency)}</td>
                <td className="py-1 text-right">{formatMoney(d.collected, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
