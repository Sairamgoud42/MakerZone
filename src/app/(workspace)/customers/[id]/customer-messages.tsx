"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { apiFetch } from "@/lib/query";
import { CHANNEL_LABELS, type CustomerChannel } from "@/modules/notifications";

export interface CustomerChannelRow {
  channel: CustomerChannel;
  accepted: boolean;
  recordedAt: string | null;
  /** Who recorded it: staff · booking · customer · reply (they replied STOP, or marked an email as spam). */
  source?: string | null;
}

const LABEL: Record<CustomerChannel, string> = {
  email: "Appointment messages by email",
  sms: "Appointment messages by SMS",
  whatsapp: "Agreed to appointment messages on WhatsApp",
};

/**
 * What the customer accepts (§8.F, A11): reminders and booking messages by
 * email and SMS unless they said no; WhatsApp only once they agreed. Each
 * change is recorded with who and when, and their upcoming reminders follow.
 * A WhatsApp STOP or an email marked as spam turns that channel off (Task 10.4).
 */
export function CustomerMessages({
  tenantId,
  customerId,
  initial,
  hasEmail,
  hasPhone,
  timeZone,
  canEdit,
}: {
  tenantId: string;
  customerId: string;
  initial: CustomerChannelRow[];
  hasEmail: boolean;
  hasPhone: boolean;
  timeZone: string;
  canEdit: boolean;
}) {
  const [rows, setRows] = useState(initial);

  const save = useMutation({
    mutationFn: (input: { channel: CustomerChannel; accepted: boolean }) =>
      apiFetch<{ data: CustomerChannelRow[] }>(
        `/api/v1/customers/${customerId}/notification-channels`,
        { method: "PATCH", headers: { "x-tenant-id": tenantId }, json: input },
      ).then((r) => r.data),
    onSuccess: (saved) => setRows(saved),
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "The change wasn't saved."),
  });

  const recorded = (iso: string) =>
    new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone }).format(new Date(iso));

  return (
    <ul className="flex flex-col gap-3" aria-label="Messages">
      {rows.map((row) => {
        const id = `customer-channel-${row.channel}`;
        const missing = row.channel === "email" ? !hasEmail : !hasPhone;
        return (
          <li key={row.channel} className="flex items-start gap-2 text-sm">
            <input
              id={id}
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={row.accepted}
              disabled={!canEdit || save.isPending}
              aria-describedby={`${id}-help`}
              onChange={(event) =>
                save.mutate({ channel: row.channel, accepted: event.target.checked })
              }
            />
            <span className="flex flex-col">
              <label htmlFor={id}>{LABEL[row.channel]}</label>
              <span id={`${id}-help`} className="text-muted-foreground">
                {row.recordedAt
                  ? `${row.accepted ? "Yes" : "No"} since ${recorded(row.recordedAt)}${
                      row.source === "reply" && !row.accepted ? ", at their request" : ""
                    }`
                  : row.channel === "whatsapp"
                    ? "Not asked yet"
                    : "Sent unless they say no"}
                {missing &&
                  ` · no ${row.channel === "email" ? "email address" : "phone number"} yet`}
              </span>
            </span>
          </li>
        );
      })}
      <li className="text-xs text-muted-foreground">
        {CHANNEL_LABELS.sms} and {CHANNEL_LABELS.whatsapp} go out only once the business turns them
        on in Settings → Notifications. Offers need the agreement under Details.
      </li>
    </ul>
  );
}
