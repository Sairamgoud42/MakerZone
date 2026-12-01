import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { ReactNode } from "react";

/**
 * One headline number. No plot, so no hover layer (dataviz: a stat tile is not
 * a chart). `value: null` means "not tracked yet" and shows a dash, never 0.
 */
export function StatTile({
  label,
  value,
  detail,
  status,
}: {
  label: string;
  value: ReactNode | null;
  detail?: ReactNode;
  /** Health tiles: status colour always comes with an icon and words. */
  status?: "good" | "warning";
}) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-card p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="font-heading text-2xl font-semibold tabular-nums">
        {value === null ? <span className="text-muted-foreground">—</span> : value}
      </span>
      {(detail || status) && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          {status === "good" && (
            <CheckCircle2 aria-hidden className="size-3.5 text-emerald-600 dark:text-emerald-400" />
          )}
          {status === "warning" && (
            <AlertTriangle aria-hidden className="size-3.5 text-amber-600 dark:text-amber-400" />
          )}
          {detail}
        </span>
      )}
    </div>
  );
}
