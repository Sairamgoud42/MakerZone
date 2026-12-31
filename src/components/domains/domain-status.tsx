import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { DOMAIN_STATUS_LABEL, type DomainStatus } from "@/modules/tenants";

const TONE: Record<DomainStatus, StatusTone> = {
  pending_verification: "warning",
  verified: "info",
  ssl_pending: "info",
  active: "success",
  inactive: "danger",
  removing: "neutral",
};

/** A custom domain's status (Task 12.4), for the business and the admin portal. */
export function DomainStatusBadge({ status }: { status: DomainStatus }) {
  return <StatusBadge tone={TONE[status]}>{DOMAIN_STATUS_LABEL[status]}</StatusBadge>;
}
