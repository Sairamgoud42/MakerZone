"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { FollowUp, FollowUpAssignee } from "@/modules/crm";

import { FollowUpForm } from "../../follow-ups/follow-up-form";
import { FollowUpList } from "../../follow-ups/follow-up-list";

/** The customer's open follow-ups, and adding one (Task 11.5). */
export function CustomerFollowUps({
  customerId,
  followUps,
  total,
  assignees,
  me,
  timeZone,
  now,
  active,
  canAdd,
}: {
  customerId: string;
  followUps: FollowUp[];
  total: number;
  assignees: FollowUpAssignee[];
  me: string;
  timeZone: string;
  now: string;
  active: boolean;
  canAdd: boolean;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      {followUps.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing to follow up.</p>
      ) : (
        <FollowUpList
          followUps={followUps}
          assignees={assignees}
          me={me}
          timeZone={timeZone}
          now={now}
          active={active}
          showCustomer={false}
        />
      )}
      {total > followUps.length && (
        <p className="text-sm text-muted-foreground">
          The {followUps.length} due soonest, of {total}.
        </p>
      )}
      {adding ? (
        <FollowUpForm
          customerId={customerId}
          assignees={assignees}
          me={me}
          timeZone={timeZone}
          onDone={() => setAdding(false)}
        />
      ) : (
        canAdd && (
          <div>
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              Add follow-up
            </Button>
          </div>
        )
      )}
    </div>
  );
}
