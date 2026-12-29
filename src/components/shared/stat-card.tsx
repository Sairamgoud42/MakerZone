import { AlertTriangle, CheckCircle2, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * One headline number. No plot, so no hover layer (dataviz: a stat card is not
 * a chart). `value: null` means "not tracked yet" and shows a dash, never 0.
 */
export function StatCard({
  label,
  value,
  fullValue,
  delta,
  note,
  status,
  icon: Icon,
}: {
  label: string;
  value: ReactNode | null;
  /** The exact figure, for screen readers, when `value` is rounded. */
  fullValue?: string;
  /** How it compares with the period before. */
  delta?: ReactNode;
  note?: ReactNode;
  /** Health: the colour always comes with an icon and the note's words. */
  status?: "good" | "warning";
  icon?: LucideIcon;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-4 shadow-xs">
      <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        {label}
        {Icon && <Icon aria-hidden className="size-4 shrink-0" />}
      </span>
      <span className="font-heading text-2xl font-semibold tracking-tight tabular-nums">
        {value === null ? (
          <span className="text-muted-foreground">—</span>
        ) : fullValue && fullValue !== value ? (
          <>
            <span aria-hidden>{value}</span>
            <span className="sr-only">{fullValue}</span>
          </>
        ) : (
          value
        )}
      </span>
      {delta}
      {(note || status) && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          {status === "good" && (
            <CheckCircle2 aria-hidden className="size-3.5 shrink-0 text-success" />
          )}
          {status === "warning" && (
            <AlertTriangle aria-hidden className="size-3.5 shrink-0 text-warning" />
          )}
          {note}
        </span>
      )}
    </div>
  );
}
