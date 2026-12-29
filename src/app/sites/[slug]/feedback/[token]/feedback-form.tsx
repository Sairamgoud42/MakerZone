"use client";

/** The customer's answer: 1 to 5 stars and a comment (Task 11.7). */
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { apiFetch, isApiError } from "@/lib/query";
import { cn } from "@/lib/utils";
import {
  FEEDBACK_COMMENT_MAX_LENGTH,
  FEEDBACK_RATINGS,
  FEEDBACK_RATING_LABEL,
  type FeedbackRating,
  type FeedbackRequest,
} from "@/modules/crm";

const TEXTAREA =
  "w-full rounded-md border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function problem(error: unknown): string {
  if (isApiError(error) && error.code === "VALIDATION_FAILED") {
    const issues = error.details?.issues as { message: string }[] | undefined;
    if (issues?.length) return issues.map((i) => i.message).join(" ");
  }
  return error instanceof Error && error.message ? error.message : "Your feedback wasn't sent.";
}

export function FeedbackForm({ token, initial }: { token: string; initial: FeedbackRequest }) {
  const commentId = useId();
  const [rating, setRating] = useState<FeedbackRating | null>(initial.rating);
  const [comment, setComment] = useState(initial.comment ?? "");
  const [sent, setSent] = useState(initial.submittedAt !== null);
  const [editing, setEditing] = useState(initial.submittedAt === null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!initial.open) {
    return (
      <p className="text-sm">
        {initial.rating
          ? `Thank you: you rated this visit ${initial.rating} out of 5.`
          : "This link has expired, so feedback for this visit is closed."}
      </p>
    );
  }

  if (sent && !editing) {
    return (
      <div className="flex flex-col gap-3" role="status">
        <p className="font-medium">Thank you for your feedback.</p>
        <p className="text-sm text-muted-foreground">
          You rated this visit {rating} out of 5{comment.trim() ? `: “${comment.trim()}”` : "."}
        </p>
        <div>
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            Change my answer
          </Button>
        </div>
      </div>
    );
  }

  const send = async () => {
    if (!rating) return setError("Choose 1 to 5 stars.");
    setPending(true);
    setError(null);
    try {
      await apiFetch<void>(`/api/public/feedback/${token}`, {
        method: "POST",
        json: { rating, ...(comment.trim() ? { comment } : {}) },
      });
      setSent(true);
      setEditing(false);
    } catch (e) {
      setError(problem(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      noValidate
      aria-label="Your feedback"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      className="flex flex-col gap-4"
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Your rating</legend>
        <div className="flex gap-1">
          {FEEDBACK_RATINGS.map((value) => (
            <label
              key={value}
              className={cn(
                "cursor-pointer rounded-md px-1 text-3xl leading-none has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                rating !== null && value <= rating ? "text-primary" : "text-muted-foreground",
              )}
            >
              <input
                type="radio"
                name="rating"
                value={value}
                checked={rating === value}
                onChange={() => setRating(value)}
                className="sr-only"
              />
              <span aria-hidden="true">{rating !== null && value <= rating ? "★" : "☆"}</span>
              <span className="sr-only">
                {value} {value === 1 ? "star" : "stars"}: {FEEDBACK_RATING_LABEL[value]}
              </span>
            </label>
          ))}
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {rating ? FEEDBACK_RATING_LABEL[rating] : "Tap a star."}
        </p>
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={commentId}>Anything you&apos;d like to tell us? (optional)</Label>
        <textarea
          id={commentId}
          rows={4}
          maxLength={FEEDBACK_COMMENT_MAX_LENGTH}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          className={TEXTAREA}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Sending…" : "Send feedback"}
        </Button>
      </div>
    </form>
  );
}
