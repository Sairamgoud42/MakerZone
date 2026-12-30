"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/forms/form-error";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/http/action-result";
import {
  ADMIN_TICKET_STATUS_LABEL,
  TICKET_BODY_MAX_LENGTH,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_LABEL,
  TICKET_STATUSES,
  type SupportAgent,
  type TicketPriority,
  type TicketStatus,
} from "@/modules/support";

import { adminReplyTicketAction, adminUpdateTicketAction } from "../actions";

type ActionError = Extract<ActionResult, { ok: false }>["error"];
type Next = "pending_customer" | "pending_internal" | "resolved";

const NEXT: readonly { value: Next; label: string }[] = [
  { value: "pending_customer", label: "Wait on the business" },
  { value: "pending_internal", label: "Keep it with us" },
  { value: "resolved", label: "Mark resolved" },
];

/**
 * A reply (the one who opened it is told by email and in the app), or an
 * internal note the business never sees.
 */
export function AdminReplyForm({ ticketId }: { ticketId: string }) {
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [next, setNext] = useState<Next>("pending_customer");
  const [error, setError] = useState<ActionError | null>(null);
  const [pending, startTransition] = useTransition();
  const issue = error?.issues?.find((i) => i.path === "body")?.message;

  const send = () =>
    startTransition(async () => {
      setError(null);
      const result = await adminReplyTicketAction(ticketId, {
        body,
        internal,
        ...(internal ? {} : { status: next }),
      });
      if (!result.ok) return setError(result.error);
      setBody("");
      toast.success(internal ? "Note added." : "Reply sent. The business is told.");
    });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className="flex flex-col gap-3"
    >
      <FormError message={error && !error.issues?.length ? error.message : undefined} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="admin-reply-body">{internal ? "Internal note" : "Reply"}</Label>
        <Textarea
          id="admin-reply-body"
          rows={5}
          maxLength={TICKET_BODY_MAX_LENGTH}
          value={body}
          aria-invalid={issue ? true : undefined}
          aria-describedby={issue ? "admin-reply-body-message" : undefined}
          onChange={(e) => setBody(e.target.value)}
        />
        {issue && (
          <p id="admin-reply-body-message" className="text-sm text-destructive">
            {issue}
          </p>
        )}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={internal}
          onChange={(e) => setInternal(e.target.checked)}
          className="size-4"
        />
        Internal note: the business doesn&apos;t see it and isn&apos;t told
      </label>
      {!internal && (
        <SelectField
          label="Then"
          value={next}
          options={NEXT}
          onChange={(e) => setNext(e.target.value as Next)}
          className="sm:w-64"
        />
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Sending…" : internal ? "Add note" : "Send reply"}
        </Button>
      </div>
    </form>
  );
}

/** Status, priority and who it is assigned to. Only what changed is sent. */
export function TicketControls({
  ticketId,
  status,
  priority,
  assignedTo,
  agents,
  me,
}: {
  ticketId: string;
  status: TicketStatus;
  priority: TicketPriority;
  assignedTo: string | null;
  agents: readonly SupportAgent[];
  /** The caller's user id. */
  me: string;
}) {
  const [nextStatus, setNextStatus] = useState(status);
  const [nextPriority, setNextPriority] = useState(priority);
  const [nextAssigned, setNextAssigned] = useState(assignedTo ?? "");
  const [error, setError] = useState<ActionError | null>(null);
  const [pending, startTransition] = useTransition();
  const issue = (path: string) => error?.issues?.find((i) => i.path === path)?.message;
  const changes = {
    ...(nextStatus !== status && { status: nextStatus }),
    ...(nextPriority !== priority && { priority: nextPriority }),
    ...(nextAssigned !== (assignedTo ?? "") && { assignedTo: nextAssigned || null }),
  };
  const changed = Object.keys(changes).length > 0;

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await adminUpdateTicketAction(ticketId, changes);
      if (!result.ok) return setError(result.error);
      toast.success(changes.status === "resolved" ? "Resolved. The business is told." : "Saved.");
    });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex flex-col gap-3"
    >
      <FormError message={error && !error.issues?.length ? error.message : undefined} />
      <SelectField
        label="Status"
        value={nextStatus}
        options={TICKET_STATUSES.map((s) => ({ value: s, label: ADMIN_TICKET_STATUS_LABEL[s] }))}
        error={issue("status")}
        onChange={(e) => setNextStatus(e.target.value as TicketStatus)}
      />
      <SelectField
        label="Priority"
        value={nextPriority}
        options={TICKET_PRIORITIES.map((p) => ({ value: p, label: TICKET_PRIORITY_LABEL[p] }))}
        error={issue("priority")}
        onChange={(e) => setNextPriority(e.target.value as TicketPriority)}
      />
      <SelectField
        label="Assigned to"
        value={nextAssigned}
        options={[
          { value: "", label: "Nobody" },
          ...agents.map((a) => ({
            value: a.userId,
            label: `${a.name ?? "Unnamed admin"}${a.userId === me ? " (you)" : ""}`,
          })),
        ]}
        error={issue("assignedTo")}
        onChange={(e) => setNextAssigned(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending || !changed}>
          {pending ? "Saving…" : "Save"}
        </Button>
        {assignedTo !== me && nextAssigned !== me && (
          <Button type="button" variant="outline" onClick={() => setNextAssigned(me)}>
            Assign to me
          </Button>
        )}
      </div>
    </form>
  );
}
