import { CircleCheck, CircleSlash, PauseCircle } from "lucide-react";

import { humanise } from "../_lib/format";

const ICONS = {
  active: CircleCheck,
  suspended: PauseCircle,
  closed: CircleSlash,
} as const;

/** A business's status: icon + word, never colour alone. */
export function StatusBadge({ status }: { status: string }) {
  const Icon = ICONS[status as keyof typeof ICONS] ?? CircleSlash;
  const tone =
    status === "active"
      ? "text-emerald-700 dark:text-emerald-400"
      : status === "suspended"
        ? "text-amber-700 dark:text-amber-400"
        : "text-muted-foreground";
  return (
    <span className={`inline-flex items-center gap-1 text-sm ${tone}`}>
      <Icon aria-hidden className="size-4" />
      {humanise(status)}
    </span>
  );
}
