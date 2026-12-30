import { StatusBadge } from "@/components/shared/status-badge";

/** Whether a branch is the default one, active or inactive. */
export function BranchBadge({ active, isDefault }: { active: boolean; isDefault: boolean }) {
  if (isDefault) return <StatusBadge tone="brand">Default</StatusBadge>;
  return active ? (
    <StatusBadge tone="success">Active</StatusBadge>
  ) : (
    <StatusBadge tone="neutral">Inactive</StatusBadge>
  );
}
