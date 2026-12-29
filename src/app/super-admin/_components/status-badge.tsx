import { CircleCheck, CircleSlash, PauseCircle, type LucideIcon } from "lucide-react";

import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";

import { humanise } from "../_lib/format";

const LOOK: Record<string, { icon: LucideIcon; tone: StatusTone }> = {
  active: { icon: CircleCheck, tone: "success" },
  suspended: { icon: PauseCircle, tone: "warning" },
};
const CLOSED = { icon: CircleSlash, tone: "neutral" } as const;

/** A business's status: icon + word, never colour alone. */
export function TenantStatusBadge({ status }: { status: string }) {
  const { icon, tone } = LOOK[status] ?? CLOSED;
  return (
    <StatusBadge tone={tone} icon={icon}>
      {humanise(status)}
    </StatusBadge>
  );
}
