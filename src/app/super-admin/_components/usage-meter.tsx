import { AlertTriangle, Ban } from "lucide-react";

/** Formats a usage value in its unit. */
export function formatUsage(value: number, unit: string): string {
  if (unit === "bytes") {
    const units = ["B", "KB", "MB", "GB", "TB"];
    let n = value;
    let i = 0;
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024;
      i++;
    }
    return `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })} ${units[i]}`;
  }
  if (unit === "inr") {
    return value.toLocaleString("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0,
    });
  }
  return value.toLocaleString("en-IN");
}

/**
 * Usage against a limit: a thin meter plus words. Colour is never the only
 * signal (dataviz: status = icon + label). No limit → no meter.
 */
export function UsageMeter({
  used,
  soft,
  hard,
  unit,
}: {
  used: number;
  soft: number | null;
  hard: number | null;
  unit: string;
}) {
  const cap = hard ?? soft;
  const atLimit = hard !== null && used >= hard;
  const warning = !atLimit && soft !== null && used >= soft;
  const share = cap ? Math.min(1, used / cap) : 0;

  return (
    <div className="flex min-w-40 flex-col gap-1">
      <span className="text-sm tabular-nums">
        {formatUsage(used, unit)}
        {cap !== null && (
          <span className="text-muted-foreground"> of {formatUsage(cap, unit)}</span>
        )}
      </span>
      {cap !== null && (
        <div className="h-1.5 w-full rounded-full bg-muted" aria-hidden>
          <div
            className={`h-full rounded-full ${atLimit ? "bg-destructive" : warning ? "bg-amber-500" : "bg-primary"}`}
            style={{ width: `${Math.max(share * 100, used > 0 ? 2 : 0)}%` }}
          />
        </div>
      )}
      {atLimit && (
        <span className="inline-flex items-center gap-1 text-xs text-destructive">
          <Ban aria-hidden className="size-3" /> At the limit: new records are blocked
        </span>
      )}
      {warning && (
        <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle aria-hidden className="size-3" /> Past the warning level
        </span>
      )}
    </div>
  );
}
