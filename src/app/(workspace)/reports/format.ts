/** How the reports write days, months, counts, hours and shares (en-IN). */
import type { ReportInterval } from "@/modules/reporting";

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const WEEKDAY = new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "UTC" });
const DAY_MONTH = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const MONTH = new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" });
const COUNT = new Intl.NumberFormat("en-IN");
const QUANTITY = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const PERCENT = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 0 });

/** "Mon, 7 Dec", with the year when the report spans more than one ("Mon, 7 Dec 2026"). */
export function dayLabel(day: string, withYear = false): string {
  const date = utc(day);
  return `${WEEKDAY.format(date)}, ${DAY_MONTH.format(date)}${withYear ? ` ${day.slice(0, 4)}` : ""}`;
}

/** "Dec 2026". */
export const monthLabel = (day: string) => `${MONTH.format(utc(day))} ${day.slice(0, 4)}`;

/** A period's label: its day, or its month. */
export const periodLabel = (period: string, interval: ReportInterval, withYear = false) =>
  interval === "month" ? monthLabel(period) : dayLabel(period, withYear);

export const countLabel = (n: number) => COUNT.format(n);
export const quantityLabel = (n: number) => QUANTITY.format(n);

/** "45m", "3h", "12h 30m". */
export function hoursLabel(minutes: number): string {
  const whole = Math.round(minutes);
  const h = Math.floor(whole / 60);
  const m = whole % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** "45%"; a dash when there is nothing to divide by. */
export const shareLabel = (share: number | null) => (share === null ? "–" : PERCENT.format(share));
