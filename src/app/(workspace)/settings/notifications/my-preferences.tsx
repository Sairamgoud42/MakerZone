"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { apiFetch } from "@/lib/query";
import {
  CHANNEL_LABELS,
  type NotificationChannel,
  type UserNotificationEventKey,
} from "@/modules/notifications";

export interface PreferenceRow {
  eventKey: UserNotificationEventKey;
  label: string;
  description: string;
  channels: { channel: NotificationChannel; enabled: boolean }[];
}

interface Change {
  eventKey: UserNotificationEventKey;
  channel: NotificationChannel;
  enabled: boolean;
}

/** The messages you may turn off for yourself (Task 10.2); each change is saved at once. */
export function MyPreferences({
  tenantId,
  initial,
}: {
  tenantId: string;
  initial: PreferenceRow[];
}) {
  const [rows, setRows] = useState(initial);

  const save = useMutation({
    mutationFn: (input: Change) =>
      apiFetch<{ data: PreferenceRow[] }>("/api/v1/me/notification-preferences", {
        method: "PATCH",
        headers: { "x-tenant-id": tenantId },
        json: input,
      }).then((r) => r.data),
    onSuccess: (saved) => setRows(saved),
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "The change wasn't saved."),
  });

  return (
    <ul className="flex flex-col divide-y rounded-lg border" aria-label="Your notifications">
      {rows.map((row) => (
        <li key={row.eventKey} className="flex flex-wrap items-start gap-x-6 gap-y-2 px-4 py-3">
          <div className="flex min-w-48 flex-1 flex-col gap-0.5">
            <span className="font-medium">{row.label}</span>
            <span className="text-sm text-muted-foreground">{row.description}</span>
          </div>
          <div className="flex gap-4">
            {row.channels.map(({ channel, enabled }) => (
              <label key={channel} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={enabled}
                  disabled={save.isPending}
                  aria-label={`${row.label}: ${CHANNEL_LABELS[channel]}`}
                  onChange={(event) =>
                    save.mutate({ eventKey: row.eventKey, channel, enabled: event.target.checked })
                  }
                />
                {CHANNEL_LABELS[channel]}
              </label>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
