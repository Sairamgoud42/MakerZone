import {
  AlertTriangle,
  CircleCheck,
  CircleSlash,
  Clock,
  PauseCircle,
  type LucideIcon,
} from "lucide-react";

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

const SUBSCRIPTION_LOOK: Record<string, { icon: LucideIcon; tone: StatusTone }> = {
  trialing: { icon: Clock, tone: "info" },
  active: { icon: CircleCheck, tone: "success" },
  past_due: { icon: AlertTriangle, tone: "warning" },
  grace: { icon: AlertTriangle, tone: "warning" },
  read_only: { icon: AlertTriangle, tone: "warning" },
  suspended: { icon: PauseCircle, tone: "warning" },
};

/** Where a business's subscription is: icon + word, never colour alone. */
export function SubscriptionStatusBadge({ status }: { status: string }) {
  const { icon, tone } = SUBSCRIPTION_LOOK[status] ?? CLOSED;
  return (
    <StatusBadge tone={tone} icon={icon}>
      {humanise(status)}
    </StatusBadge>
  );
}
