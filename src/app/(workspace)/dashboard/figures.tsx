/**
 * The dashboard's stat tiles (Task 8.2): a label, the value and how it
 * compares with the period before. The words carry the direction; the arrow's
 * colour only says whether that is good.
 */
import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import type { ReactNode } from "react";

import { formatMoney } from "@/modules/core";
import { change } from "@/modules/reporting";

/** In full under a lakh (₹45,600); compact from there (₹12.3L, ₹1.2Cr). */
export function moneyFigure(amount: number, currency: string): string {
  if (Math.abs(amount) < 100_000) return formatMoney(Math.round(amount), currency);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(amount);
}

/** "Up 12% on yesterday", with an arrow coloured by whether up is good. */
export function Delta({
  current,
  previous,
  comparedWith,
  upIsGood = true,
}: {
  current: number;
  previous: number;
  comparedWith: string;
  upIsGood?: boolean;
}) {
  const fraction = change(current, previous);
  const percent = fraction === null ? null : Math.round(Math.abs(fraction) * 100);
  const direction =
    current === previous || percent === 0 ? "same" : current > previous ? "up" : "down";
  const text =
    direction === "same"
      ? `${current === previous ? "Same as" : "About the same as"} ${comparedWith}`
      : percent === null
        ? `Up from 0 ${comparedWith}`
        : `${direction === "up" ? "Up" : "Down"} ${percent}% on ${comparedWith}`;
  const good = direction === "same" ? null : (direction === "up") === upIsGood;
  const Icon = direction === "up" ? TrendingUp : direction === "down" ? TrendingDown : Minus;

  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <Icon
        aria-hidden
        className={`size-3.5 shrink-0 ${good === null ? "" : good ? "text-viz-good" : "text-viz-critical"}`}
      />
      {text}
    </span>
  );
}

export function StatTile({
  label,
  value,
  fullValue,
  delta,
  note,
}: {
  label: string;
  value: string;
  /** The exact figure, for screen readers, when `value` is rounded. */
  fullValue?: string;
  delta?: ReactNode;
  note?: string;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-card p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="font-heading text-2xl font-semibold">
        {fullValue && fullValue !== value ? (
          <>
            <span aria-hidden>{value}</span>
            <span className="sr-only">{fullValue}</span>
          </>
        ) : (
          value
        )}
      </span>
      {delta}
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </div>
  );
}
