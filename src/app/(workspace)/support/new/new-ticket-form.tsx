"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/http/action-result";
import {
  TICKET_BODY_MAX_LENGTH,
  TICKET_CATEGORIES,
  TICKET_CATEGORY_LABEL,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_LABEL,
  TICKET_SLA_HOURS,
  TICKET_SUBJECT_MAX_LENGTH,
  type TicketCategory,
  type TicketPriority,
} from "@/modules/support";

import { createTicketAction } from "../actions";

const replyWithin = (p: TicketPriority) => `We reply within ${TICKET_SLA_HOURS[p]} hours.`;

const PRIORITY_HINT: Record<TicketPriority, string> = {
  urgent: "The business can't work.",
  high: "Something important isn't working.",
  normal: "A problem or a question.",
  low: "Whenever you can.",
};

/** Opens a ticket, then shows it. */
export function NewTicketForm() {
  const router = useRouter();
  const [category, setCategory] = useState<TicketCategory | "">("");
  const [priority, setPriority] = useState<TicketPriority>("normal");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<Extract<ActionResult, { ok: false }>["error"] | null>(null);
  const [pending, startTransition] = useTransition();
  const issue = (path: string) => error?.issues?.find((i) => i.path === path)?.message;

  const send = () =>
    startTransition(async () => {
      setError(null);
      const result = await createTicketAction({ category, priority, subject, body });
      if (!result.ok) return setError(result.error);
      toast.success("Ticket sent. We'll reply here and by email.");
      router.push(`/support/${result.data}`);
    });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className="flex max-w-2xl flex-col gap-4"
    >
      <FormError message={error && !error.issues?.length ? error.message : undefined} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="What is it about?"
          value={category}
          options={[
            { value: "", label: "Choose…" },
            ...TICKET_CATEGORIES.map((c) => ({ value: c, label: TICKET_CATEGORY_LABEL[c] })),
          ]}
          error={issue("category")}
          onChange={(e) => setCategory(e.target.value as TicketCategory | "")}
        />
        <SelectField
          label="How urgent?"
          value={priority}
          options={TICKET_PRIORITIES.map((p) => ({
            value: p,
            label: `${TICKET_PRIORITY_LABEL[p]}: ${PRIORITY_HINT[p].toLowerCase()}`,
          }))}
          hint={issue("priority") ? undefined : replyWithin(priority)}
          error={issue("priority")}
          onChange={(e) => setPriority(e.target.value as TicketPriority)}
        />
      </div>
      <FormField
        label="Subject"
        value={subject}
        maxLength={TICKET_SUBJECT_MAX_LENGTH}
        placeholder="Invoices show the wrong GSTIN"
        error={issue("subject")}
        onChange={(e) => setSubject(e.target.value)}
      />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ticket-body">What&apos;s happening?</Label>
        <Textarea
          id="ticket-body"
          rows={8}
          maxLength={TICKET_BODY_MAX_LENGTH}
          value={body}
          aria-invalid={issue("body") ? true : undefined}
          aria-describedby="ticket-body-message"
          onChange={(e) => setBody(e.target.value)}
        />
        <p
          id="ticket-body-message"
          className={issue("body") ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
        >
          {issue("body") ??
            "What you did, what you expected and what happened instead. Never send passwords or card numbers."}
        </p>
      </div>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Sending…" : "Send to support"}
        </Button>
      </div>
    </form>
  );
}
