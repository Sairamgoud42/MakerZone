import { INVOICE_STATUS_LABELS, type InvoiceStatus } from "@/modules/core";

const STYLE: Record<InvoiceStatus, string> = {
  unpaid: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  partially_paid: "bg-sky-500/15 text-sky-800 dark:text-sky-300",
  paid: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  cancelled: "bg-muted text-muted-foreground line-through",
};

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STYLE[status]}`}>
      {INVOICE_STATUS_LABELS[status]}
    </span>
  );
}
