"use client";

import { Star } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/forms/form-error";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/http/action-result";
import { cn } from "@/lib/utils";
import { TICKET_BODY_MAX_LENGTH, TICKET_RATING_COMMENT_MAX_LENGTH } from "@/modules/support";

import { closeTicketAction, rateTicketAction, replyTicketAction } from "../actions";

type ActionError = Extract<ActionResult, { ok: false }>["error"];

/** A reply from the business. A resolved ticket opens again. */
export function ReplyForm({ ticketId, reopens }: { ticketId: string; reopens: boolean }) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<ActionError | null>(null);
  const [pending, startTransition] = useTransition();
  const issue = error?.issues?.find((i) => i.path === "body")?.message;

  const send = () =>
    startTransition(async () => {
      setError(null);
      const result = await replyTicketAction(ticketId, { body });
      if (!result.ok) return setError(result.error);
      setBody("");
      toast.success(reopens ? "Reply sent. The ticket is open again." : "Reply sent.");
    });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className="flex flex-col gap-2"
    >
      <FormError message={error && !error.issues?.length ? error.message : undefined} />
      <Label htmlFor="reply-body">Your reply</Label>
      <Textarea
        id="reply-body"
        rows={4}
        maxLength={TICKET_BODY_MAX_LENGTH}
        value={body}
        aria-invalid={issue ? true : undefined}
        aria-describedby={issue || reopens ? "reply-body-message" : undefined}
        onChange={(e) => setBody(e.target.value)}
      />
      {(issue || reopens) && (
        <p
          id="reply-body-message"
          className={issue ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
        >
          {issue ?? "It's resolved. Replying opens it again."}
        </p>
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Sending…" : "Send reply"}
        </Button>
      </div>
    </form>
  );
}

export function CloseTicketButton({ ticketId }: { ticketId: string }) {
  return (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="outline">
          Close ticket
        </Button>
      }
      title="Close this ticket?"
      description="Closed tickets take no more replies. If you need help again, open a new one."
      confirmLabel="Close ticket"
      destructive={false}
      onConfirm={async () => {
        const result = await closeTicketAction(ticketId);
        if (result.ok) toast.success("Ticket closed.");
        else toast.error(result.error.message);
      }}
    />
  );
}

/** How the help was, 1 to 5, once it is resolved or closed. */
export function RatingForm({
  ticketId,
  rating,
  comment,
}: {
  ticketId: string;
  rating: number | null;
  comment: string | null;
}) {
  const [value, setValue] = useState(rating ?? 0);
  const [text, setText] = useState(comment ?? "");
  const [error, setError] = useState<ActionError | null>(null);
  const [pending, startTransition] = useTransition();

  const send = () =>
    startTransition(async () => {
      setError(null);
      const result = await rateTicketAction(ticketId, {
        rating: value,
        ...(text.trim() ? { comment: text } : {}),
      });
      if (!result.ok) return setError(result.error);
      toast.success("Thanks for telling us.");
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
      <FormError
        message={
          error ? (error.issues?.map((i) => i.message).join(" ") ?? error.message) : undefined
        }
      />
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">How did we do?</legend>
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="cursor-pointer">
              <input
                type="radio"
                name="rating"
                value={n}
                checked={value === n}
                onChange={() => setValue(n)}
                className="peer sr-only"
              />
              <span className="sr-only">{n} of 5</span>
              <Star
                aria-hidden
                className={cn(
                  "size-7 rounded-sm peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50",
                  n <= value ? "fill-warning text-warning" : "text-muted-foreground",
                )}
              />
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="rating-comment">Anything to add? (optional)</Label>
        <Textarea
          id="rating-comment"
          rows={2}
          maxLength={TICKET_RATING_COMMENT_MAX_LENGTH}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <div>
        <Button type="submit" variant="outline" disabled={pending || value === 0}>
          {pending ? "Sending…" : rating ? "Change rating" : "Send rating"}
        </Button>
      </div>
    </form>
  );
}
