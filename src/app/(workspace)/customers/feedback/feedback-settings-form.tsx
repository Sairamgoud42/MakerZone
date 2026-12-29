"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/http/action-result";
import { FEEDBACK_DELAY_MAX_HOURS, type FeedbackSettings } from "@/modules/crm";

import { saveFeedbackSettingsAction } from "./actions";

/** Whether customers are asked for feedback after a visit, and when (Task 11.7). */
export function FeedbackSettingsForm({ initial }: { initial: FeedbackSettings }) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [hours, setHours] = useState(String(initial.delayHours));
  const [error, setError] = useState<Extract<ActionResult, { ok: false }>["error"] | null>(null);
  const [pending, startTransition] = useTransition();
  const issue = (path: string) => error?.issues?.find((i) => i.path === path)?.message;

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await saveFeedbackSettingsAction({
        enabled,
        delayHours: hours.trim() === "" ? Number.NaN : Number(hours),
      });
      if (!result.ok) return setError(result.error);
      toast.success(
        enabled ? "Customers will be asked for feedback." : "Feedback requests are off.",
      );
    });

  return (
    <form
      noValidate
      aria-label="Feedback requests"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex flex-col gap-3"
    >
      <FormError message={error && !error.issues?.length ? error.message : undefined} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Ask customers for feedback after a completed visit
      </label>
      <div className="max-w-48">
        <FormField
          label="Hours after the visit"
          type="number"
          inputMode="numeric"
          min={0}
          max={FEEDBACK_DELAY_MAX_HOURS}
          value={hours}
          disabled={!enabled}
          error={issue("delayHours")}
          onChange={(e) => setHours(e.target.value)}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        By email, and by WhatsApp or SMS once those messages are set up, to customers who accept
        them. Not more than once a week per customer.
      </p>
      <div>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}
