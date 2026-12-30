"use client";

import { useId, useState, useTransition } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/http/action-result";
import {
  REVISIT_DAYS_MAX,
  REVISIT_DAYS_MIN,
  SEND_HOUR_MAX,
  SEND_HOUR_MIN,
  hourLabel,
  type CustomerReminderSettings,
} from "@/modules/crm";

import { saveCustomerReminderSettingsAction } from "./actions";

const HOURS = Array.from(
  { length: SEND_HOUR_MAX - SEND_HOUR_MIN + 1 },
  (_, i) => SEND_HOUR_MIN + i,
);

/** Which greetings and re-visit reminders go to customers, and when (Task 11.10). */
export function ReminderSettingsForm({ initial }: { initial: CustomerReminderSettings }) {
  const [birthday, setBirthday] = useState(initial.birthday);
  const [anniversary, setAnniversary] = useState(initial.anniversary);
  const [revisit, setRevisit] = useState(initial.revisit);
  const [days, setDays] = useState(String(initial.revisitAfterDays));
  const [sendHour, setSendHour] = useState(initial.sendHour);
  const [error, setError] = useState<Extract<ActionResult, { ok: false }>["error"] | null>(null);
  const [pending, startTransition] = useTransition();
  const hourId = useId();
  const issue = (path: string) => error?.issues?.find((i) => i.path === path)?.message;

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await saveCustomerReminderSettingsAction({
        birthday,
        anniversary,
        revisit,
        revisitAfterDays: days.trim() === "" ? Number.NaN : Number(days),
        sendHour,
      });
      if (!result.ok) return setError(result.error);
      toast.success(
        birthday || anniversary || revisit
          ? "Customer messages saved."
          : "Birthday, anniversary and re-visit messages are off.",
      );
    });

  return (
    <form
      noValidate
      aria-label="Customer messages"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="flex flex-col gap-3"
    >
      <FormError message={error && !error.issues?.length ? error.message : undefined} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={birthday} onChange={(e) => setBirthday(e.target.checked)} />
        Wish customers a happy birthday
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={anniversary}
          onChange={(e) => setAnniversary(e.target.checked)}
        />
        Wish customers a happy anniversary
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={revisit} onChange={(e) => setRevisit(e.target.checked)} />
        Remind customers who haven&apos;t been back
      </label>
      <div className="flex flex-wrap gap-4">
        <div className="max-w-48">
          <FormField
            label="Days after the last visit"
            type="number"
            inputMode="numeric"
            min={REVISIT_DAYS_MIN}
            max={REVISIT_DAYS_MAX}
            value={days}
            disabled={!revisit}
            error={issue("revisitAfterDays")}
            onChange={(e) => setDays(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={hourId}>Send from</Label>
          <NativeSelect
            id={hourId}
            value={String(sendHour)}
            onChange={(e) => setSendHour(Number(e.target.value))}
          >
            {HOURS.map((h) => (
              <NativeSelectOption key={h} value={String(h)}>
                {hourLabel(h)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {issue("sendHour") && <p className="text-sm text-destructive">{issue("sendHour")}</p>}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Once a day, in the business&apos;s time zone, only to customers who agreed to marketing
        messages. By email, and by WhatsApp or SMS once those messages are set up. A re-visit
        reminder isn&apos;t sent to someone who has booked again.
      </p>
      <div>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}
