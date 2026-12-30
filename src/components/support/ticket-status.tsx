import { AlarmClock, CheckCircle2, CircleDot, Clock, Lock } from "lucide-react";

import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import {
  ADMIN_TICKET_STATUS_LABEL,
  TICKET_STATUS_LABEL,
  type TicketStatus,
} from "@/modules/support";

/** Who is looking: the business, or platform support. What needs doing differs. */
export type TicketSide = "member" | "support";

const TONE: Record<TicketSide, Record<TicketStatus, StatusTone>> = {
  member: {
    open: "info",
    pending_internal: "info",
    pending_customer: "warning",
    resolved: "success",
    closed: "neutral",
  },
  support: {
    open: "warning",
    pending_internal: "warning",
    pending_customer: "info",
    resolved: "success",
    closed: "neutral",
  },
};

const ICON = {
  open: CircleDot,
  pending_internal: Clock,
  pending_customer: Clock,
  resolved: CheckCircle2,
  closed: Lock,
} as const;

export function TicketStatusBadge({ status, side }: { status: TicketStatus; side: TicketSide }) {
  const label = side === "member" ? TICKET_STATUS_LABEL[status] : ADMIN_TICKET_STATUS_LABEL[status];
  return (
    <StatusBadge tone={TONE[side][status]} icon={ICON[status]}>
      {label}
    </StatusBadge>
  );
}

/** No first reply yet and past its due time. */
export function OverdueBadge() {
  return (
    <StatusBadge tone="danger" icon={AlarmClock}>
      Overdue
    </StatusBadge>
  );
}
