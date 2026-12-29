"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { FollowUp, FollowUpAssignee, FollowUpStatus } from "@/modules/crm";
import { formatPhone } from "@/modules/customers";

import { updateFollowUpAction } from "./actions";
import { FollowUpForm } from "./follow-up-form";

interface Props {
  followUps: FollowUp[];
  assignees: FollowUpAssignee[];
  me: string;
  timeZone: string;
  /** When the page was made: what is overdue. */
  now: string;
  /** The business is active. */
  active: boolean;
  /** Off on the customer's own page. */
  showCustomer?: boolean;
}

/** Follow-ups with what the caller may do about each. */
export function FollowUpList({ followUps, ...rest }: Props) {
  return (
    <ul className="divide-y rounded-xl border bg-card" aria-label="Follow-ups">
      {followUps.map((f) => (
        <Row key={f.id} followUp={f} {...rest} />
      ))}
    </ul>
  );
}

function Row({
  followUp: f,
  assignees,
  me,
  timeZone,
  now,
  active,
  showCustomer = true,
}: Omit<Props, "followUps"> & { followUp: FollowUp }) {
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const when = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  const overdue = f.status === "open" && new Date(f.dueAt) < new Date(now);

  const setStatus = (status: FollowUpStatus, done: string) =>
    startTransition(async () => {
      const result = await updateFollowUpAction(f.id, { status });
      if (result.ok) toast.success(done);
      else toast.error(result.error.message);
    });

  if (editing) {
    return (
      <li className="p-3">
        <FollowUpForm
          customerId={f.customerId}
          followUp={f}
          assignees={assignees}
          me={me}
          timeZone={timeZone}
          onDone={() => setEditing(false)}
        />
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
        <span className={f.status === "open" ? "font-medium" : "text-muted-foreground"}>
          {f.note}
        </span>
        <span className="text-muted-foreground">
          {showCustomer && (
            <>
              <Link href={`/customers/${f.customerId}`} className="underline underline-offset-4">
                {f.customerName}
              </Link>
              {f.customerPhone && <> {formatPhone(f.customerPhone)}</>} ·{" "}
            </>
          )}
          {f.assignedTo === me ? "You" : f.assigneeName} ·{" "}
          {overdue && <span className="font-medium text-destructive">Overdue · </span>}
          {f.status === "open"
            ? when.format(new Date(f.dueAt))
            : `${f.status === "done" ? "Done" : "Cancelled"} ${f.closedAt ? when.format(new Date(f.closedAt)) : ""}`}
        </span>
      </div>
      {active && f.mayChange && (
        <div className="flex gap-1">
          {f.status === "open" ? (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => setStatus("done", "Follow-up done.")}
              >
                Done<span className="sr-only">: {f.note}</span>
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => setEditing(true)}>
                Edit<span className="sr-only">: {f.note}</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => setStatus("cancelled", "Follow-up cancelled.")}
              >
                Not needed<span className="sr-only">: {f.note}</span>
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => setStatus("open", "Follow-up opened again.")}
            >
              Open again<span className="sr-only">: {f.note}</span>
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
