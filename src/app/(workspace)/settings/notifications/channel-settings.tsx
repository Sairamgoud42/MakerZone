"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { apiFetch } from "@/lib/query";
import { CHANNEL_LABELS, type CustomerChannel } from "@/modules/notifications";

export interface ChannelRow {
  channel: CustomerChannel;
  enabled: boolean;
  remindersReady: boolean;
  available: boolean;
  /** SMS, WhatsApp: this month's messages, the allowance (null: no limit) and credits. */
  usage?: { used: number; allowance: number | null; credits: number } | null;
}

const count = (n: number) => n.toLocaleString("en-IN");

/** What the business has left on a paid channel this month (Task 10.5). */
export function usageText(usage: NonNullable<ChannelRow["usage"]>): string {
  const { used, allowance, credits } = usage;
  const left = `${count(credits)} ${credits === 1 ? "credit" : "credits"} left`;
  if (allowance === null) return `This month: ${count(used)} sent. Your plan has no limit.`;
  if (allowance === 0) {
    return credits > 0
      ? `Not included in your plan: ${left}.`
      : "Not included in your plan, and no credits: these messages aren't sent.";
  }
  const included = `This month: ${count(Math.min(used, allowance))} of ${count(allowance)} included`;
  if (used >= allowance && credits === 0) {
    return `${included}, and no credits left: these messages are paused until next month.`;
  }
  return `${included} · ${left}`;
}

const DESCRIPTION: Record<CustomerChannel, string> = {
  email: "Free. Customers with an email address get it.",
  sms: "To the customer's phone, unless they asked not to. Instead of WhatsApp when it can't be used.",
  whatsapp: "To the customer's phone, once they agreed to WhatsApp messages. Used instead of SMS.",
};

/** What the business's customers get messages on (Task 10.2); each change is saved at once. */
export function ChannelSettings({
  tenantId,
  initial,
  canEdit,
}: {
  tenantId: string;
  initial: ChannelRow[];
  canEdit: boolean;
}) {
  const [rows, setRows] = useState(initial);

  const save = useMutation({
    mutationFn: (input: { channel: CustomerChannel; enabled: boolean }) =>
      apiFetch<{ data: ChannelRow[] }>("/api/v1/notification-settings", {
        method: "PATCH",
        headers: { "x-tenant-id": tenantId },
        json: input,
      }).then((r) => r.data),
    onSuccess: (saved, input) => {
      setRows(saved);
      toast.success(
        `${CHANNEL_LABELS[input.channel]} ${input.enabled ? "turned on" : "turned off"}. Upcoming reminders follow.`,
      );
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "The change wasn't saved."),
  });

  return (
    <ul className="flex flex-col divide-y rounded-lg border" aria-label="Channels">
      {rows.map((row) => {
        const id = `channel-${row.channel}`;
        // Turning on needs the platform to send on it; turning off is always possible.
        const locked = !canEdit || save.isPending || (!row.enabled && !row.available);
        return (
          <li key={row.channel} className="flex items-start gap-3 px-4 py-3">
            <input
              id={id}
              type="checkbox"
              className="mt-1 size-4 accent-primary"
              checked={row.enabled}
              disabled={locked}
              aria-describedby={`${id}-help`}
              onChange={(event) =>
                save.mutate({ channel: row.channel, enabled: event.target.checked })
              }
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <label htmlFor={id} className="font-medium">
                {CHANNEL_LABELS[row.channel]}
              </label>
              <p id={`${id}-help`} className="text-sm text-muted-foreground">
                {DESCRIPTION[row.channel]}
                {!row.available && " Not set up on MakerZone yet."}
                {row.available && !row.remindersReady && (
                  <> Appointment reminders wait for their template to be approved.</>
                )}
              </p>
              {row.usage && (
                <p id={`${id}-usage`} className="text-sm">
                  {usageText(row.usage)}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
