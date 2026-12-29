import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { INVOICE_STATUS_LABELS, type InvoiceStatus } from "@/modules/core";

const TONE: Record<InvoiceStatus, StatusTone> = {
  unpaid: "warning",
  partially_paid: "info",
  paid: "success",
  cancelled: "neutral",
};

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  return (
    <StatusBadge
      tone={TONE[status]}
      className={status === "cancelled" ? "line-through" : undefined}
    >
      {INVOICE_STATUS_LABELS[status]}
    </StatusBadge>
  );
}
