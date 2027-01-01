"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/query";
import {
  CONSENT_PURPOSE_LABEL,
  type ConsentChoices,
  type ConsentPreferences,
  type MessageChannel,
} from "@/modules/privacy";

const CHANNEL_HINT: Record<MessageChannel, string> = {
  email: "Booking confirmations, reminders and receipts by email.",
  sms: "Reminders and updates by text message.",
  whatsapp: "Reminders and updates on WhatsApp.",
};

function problem(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "Your choice wasn't saved.";
}

/** A customer's choices: offers and greetings, and the channels the business uses. */
export function ConsentForm({ token, initial }: { token: string; initial: ConsentPreferences }) {
  const [current, setCurrent] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (choices: ConsentChoices, done: string) => {
    setPending(true);
    setError(null);
    setSaved(null);
    try {
      const next = await apiFetch<{ data: ConsentPreferences }>(`/api/public/consent/${token}`, {
        method: "PUT",
        json: choices,
      }).then((r) => r.data);
      setCurrent(next);
      setDraft(next);
      setSaved(done);
    } catch (e) {
      setError(problem(e));
    } finally {
      setPending(false);
    }
  };

  const changes: ConsentChoices = {
    ...(draft.marketing !== current.marketing ? { marketing: draft.marketing } : {}),
    ...Object.fromEntries(
      draft.channels
        .filter(
          (c) => current.channels.find((x) => x.channel === c.channel)?.accepted !== c.accepted,
        )
        .map((c) => [c.channel, c.accepted]),
    ),
  };
  const changed = Object.keys(changes).length > 0;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm">
        Hi {current.customerName}, choose what you&apos;d like to get from {current.businessName}.
      </p>

      {current.marketing && (
        <div className="flex flex-col gap-2 rounded-lg border p-3">
          <p className="text-sm">
            You get offers, birthday greetings and visit reminders from {current.businessName}.
          </p>
          <Button
            variant="outline"
            className="self-start"
            disabled={pending}
            onClick={() =>
              void save(
                { marketing: false },
                `You won't get offers or greetings from ${current.businessName} any more.`,
              )
            }
          >
            Unsubscribe from offers
          </Button>
        </div>
      )}

      <form
        method="post"
        aria-label="Your message choices"
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) void save(changes, "Your choices are saved.");
        }}
      >
        <label htmlFor="consent-marketing" className="flex items-start gap-2 text-sm">
          <input
            id="consent-marketing"
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            checked={draft.marketing}
            onChange={(e) => setDraft((d) => ({ ...d, marketing: e.target.checked }))}
          />
          <span>
            <span className="font-medium">{CONSENT_PURPOSE_LABEL.marketing}</span>
            <span className="block text-muted-foreground">
              Offers, birthday and anniversary greetings, and reminders to visit again.
            </span>
          </span>
        </label>
        {draft.channels.map((c) => (
          <label
            key={c.channel}
            htmlFor={`consent-${c.channel}`}
            className="flex items-start gap-2 text-sm"
          >
            <input
              id={`consent-${c.channel}`}
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={c.accepted}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  channels: d.channels.map((x) =>
                    x.channel === c.channel ? { ...x, accepted: e.target.checked } : x,
                  ),
                }))
              }
            />
            <span>
              <span className="font-medium">{CONSENT_PURPOSE_LABEL[c.channel]}</span>
              <span className="block text-muted-foreground">{CHANNEL_HINT[c.channel]}</span>
            </span>
          </label>
        ))}
        <Button type="submit" className="self-start" disabled={pending || !changed}>
          {pending ? "Saving…" : "Save my choices"}
        </Button>
      </form>

      {saved && (
        <p role="status" className="text-sm font-medium">
          {saved}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
