"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/http/action-result";
import {
  LEAVE_STATUS_LABEL,
  LEAVE_TYPE_LABEL,
  describeLeave,
  leaveDayCount,
  type LeaveStatusInput,
  type StaffLeave,
} from "@/modules/appointments";

export interface LeaveItem {
  leave: StaffLeave;
  /** Shown on the business-wide list. */
  staffName?: string;
  /** May approve / reject it (see canDecideLeave). */
  canDecide: boolean;
  /** The viewer's own leave: their request can be withdrawn. */
  isOwn: boolean;
}

const STATUS_CLASS: Record<StaffLeave["status"], string> = {
  requested: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  approved: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  rejected: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};

const DONE: Record<LeaveStatusInput["status"], string> = {
  approved: "Leave approved.",
  rejected: "Leave rejected.",
  cancelled: "Leave cancelled.",
};

export function LeaveList({
  items,
  empty,
  disabled = false,
  onSetStatus,
}: {
  items: LeaveItem[];
  empty: string;
  disabled?: boolean;
  onSetStatus: (
    staffId: string,
    leaveId: string,
    values: LeaveStatusInput,
  ) => Promise<ActionResult>;
}) {
  const [pending, startTransition] = useTransition();

  if (items.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;

  const act = (leave: StaffLeave, status: LeaveStatusInput["status"]) =>
    startTransition(async () => {
      const result = await onSetStatus(leave.staffId, leave.id, { status });
      if (result.ok) toast.success(DONE[status]);
      else toast.error(result.error.message);
    });

  return (
    <ul className="divide-y rounded-lg border">
      {items.map(({ leave, staffName, canDecide, isOwn }) => {
        const open = leave.status === "requested" || leave.status === "approved";
        const canDecideThis = !disabled && canDecide && leave.status === "requested";
        const canCancel =
          !disabled && open && (canDecide || (isOwn && leave.status === "requested"));
        const days = leaveDayCount(leave);
        return (
          <li key={leave.id} className="flex flex-wrap items-start justify-between gap-3 p-3">
            <div className="flex flex-col gap-1 text-sm">
              <span className="font-medium">
                {staffName ? `${staffName} · ` : ""}
                {describeLeave(leave)}
              </span>
              <span className="text-muted-foreground">
                {LEAVE_TYPE_LABEL[leave.leaveType]} · {days} {days === 1 ? "day" : "days"}
                {leave.note ? ` · ${leave.note}` : ""}
              </span>
              {leave.decisionNote && (
                <span className="text-muted-foreground">Note: {leave.decisionNote}</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_CLASS[leave.status]}`}>
                {LEAVE_STATUS_LABEL[leave.status]}
              </span>
              {canDecideThis && (
                <>
                  <Button size="sm" disabled={pending} onClick={() => act(leave, "approved")}>
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => act(leave, "rejected")}
                  >
                    Reject
                  </Button>
                </>
              )}
              {canCancel && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => act(leave, "cancelled")}
                >
                  {isOwn && !canDecide ? "Withdraw" : "Cancel leave"}
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
