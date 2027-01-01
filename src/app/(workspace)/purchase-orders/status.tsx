import { Badge } from "@/components/ui/badge";
import { PURCHASE_ORDER_STATUS_LABELS, type PurchaseOrderStatus } from "@/modules/inventory";

const VARIANTS: Record<PurchaseOrderStatus, "secondary" | "default" | "outline" | "destructive"> = {
  draft: "secondary",
  approved: "default",
  partially_received: "default",
  received: "outline",
  cancelled: "destructive",
};

export function StatusBadge({ status }: { status: PurchaseOrderStatus }) {
  return <Badge variant={VARIANTS[status]}>{PURCHASE_ORDER_STATUS_LABELS[status]}</Badge>;
}

const DATE = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });

/** "12 Jan 2027" for a YYYY-MM-DD date. */
export function formatDate(date: string): string {
  return DATE.format(new Date(`${date}T00:00:00Z`));
}
