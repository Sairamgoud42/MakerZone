"use client";

import { useId, useState } from "react";
import { toast } from "sonner";

import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { apiFetch } from "@/lib/query";
import { fromLocal, toLocal } from "@/modules/appointments";
import {
  CALL_OUTCOMES,
  CALL_OUTCOME_LABEL,
  CONTACT_CHANNELS,
  CONTACT_CHANNEL_LABEL,
  CONTACT_NOTE_MAX_LENGTH,
  MESSAGE_STATUS_LABEL,
  messageLabel,
  type CallOutcome,
  type CommunicationContact,
  type CommunicationItem,
  type ContactChannel,
  type ContactDirection,
  type CustomerCommunications as Page,
} from "@/modules/crm";
import { formatPhone } from "@/modules/customers";

const TEXTAREA =
  "w-full rounded-md border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const MESSAGE_CHANNEL_LABEL = { email: "Email", sms: "SMS", whatsapp: "WhatsApp" } as const;

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const minutesOf = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

/** "Mon, 14 Dec 2026, 10:00 am" in the business's time zone. */
function formatWhen(iso: string, timeZone: string) {
  const at = new Date(iso);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-IN", { ...options, timeZone }).format(at);
  return `${part({ weekday: "short" })}, ${part({ day: "numeric", month: "short", year: "numeric" })}, ${part({ hour: "numeric", minute: "2-digit" })}`;
}

/** "Call made", "WhatsApp received", "In person". */
export function contactTitle(contact: Pick<CommunicationContact, "channel" | "direction">) {
  const inbound = contact.direction === "inbound";
  switch (contact.channel) {
    case "call":
      return inbound ? "Call received" : "Call made";
    case "in_person":
      return inbound ? "They came in" : "Met in person";
    case "other":
      return "Other contact";
    default:
      return `${CONTACT_CHANNEL_LABEL[contact.channel]} ${inbound ? "received" : "sent"}`;
  }
}

const message = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/**
 * Everything sent to the customer and every call or contact the team logged,
 * latest first (FR-CRM-06); "Show earlier" loads the page before. Messages
 * show what they were and how they went, never their text.
 */
export function CustomerCommunications({
  tenantId,
  customerId,
  initial,
  timeZone,
  canLog,
  canRemoveAny,
}: {
  tenantId: string;
  customerId: string;
  initial: Page;
  timeZone: string;
  /** crm.note.create, in an active business. */
  canLog: boolean;
  /** crm.note.delete: also contacts others logged. */
  canRemoveAny: boolean;
}) {
  const base = `/api/v1/customers/${customerId}/communications`;
  const headers = { "x-tenant-id": tenantId };
  const [items, setItems] = useState(initial.data);
  const [next, setNext] = useState(initial.next);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);

  const reload = async () => {
    const page = await apiFetch<Page>(base, { headers });
    setItems(page.data);
    setNext(page.next);
  };

  const loadEarlier = async () => {
    if (!next) return;
    setLoading(true);
    setProblem(null);
    try {
      const params = new URLSearchParams({ before: next.before, beforeId: next.beforeId });
      const page = await apiFetch<Page>(`${base}?${params}`, { headers });
      setItems((shown) => [...shown, ...page.data]);
      setNext(page.next);
    } catch (error) {
      setProblem(message(error, "The earlier history didn't load."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {canLog &&
        (logging ? (
          <LogContactForm
            base={base}
            headers={headers}
            timeZone={timeZone}
            onDone={async (logged) => {
              setLogging(false);
              if (logged) await reload().catch(() => undefined);
            }}
          />
        ) : (
          <div>
            <Button size="sm" variant="outline" onClick={() => setLogging(true)}>
              Log a call or contact
            </Button>
          </div>
        ))}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing sent or logged yet.</p>
      ) : (
        <ol className="flex flex-col" aria-label="Contact history">
          {items.map((item) => (
            <li
              key={`${item.kind}-${item.id}`}
              className="flex flex-col gap-0.5 border-l-2 py-2 pl-4 text-sm"
            >
              <time dateTime={item.at} className="text-xs text-muted-foreground">
                {formatWhen(item.at, timeZone)}
              </time>
              <Entry
                item={item}
                path={`${base}/${item.id}`}
                headers={headers}
                canRemove={item.kind === "contact" && canLog && (item.mine || canRemoveAny)}
                onRemoved={() =>
                  setItems((shown) =>
                    shown.filter((i) => !(i.kind === "contact" && i.id === item.id)),
                  )
                }
              />
            </li>
          ))}
        </ol>
      )}
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      {next && (
        <div>
          <Button variant="outline" size="sm" disabled={loading} onClick={loadEarlier}>
            {loading ? "Loading…" : "Show earlier"}
          </Button>
        </div>
      )}
    </div>
  );
}

function Entry({
  item,
  path,
  headers,
  canRemove,
  onRemoved,
}: {
  item: CommunicationItem;
  path: string;
  headers: Record<string, string>;
  canRemove: boolean;
  onRemoved: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);

  if (item.kind === "message") {
    const to = item.channel === "email" ? item.to : formatPhone(item.to);
    return (
      <p>
        <span className="font-medium">
          {MESSAGE_CHANNEL_LABEL[item.channel]}: {messageLabel(item.eventKey)}
        </span>
        {to && <> to {to}</>}
        <span className="text-muted-foreground">
          {" · "}
          {MESSAGE_STATUS_LABEL[item.status]}
        </span>
      </p>
    );
  }

  const remove = async () => {
    setRemoving(true);
    try {
      await apiFetch<void>(path, { method: "DELETE", headers });
      toast.success("Removed from the history.");
      onRemoved();
    } catch (error) {
      toast.error(message(error, "It wasn't removed."));
      setRemoving(false);
      setConfirming(false);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <p>
        <span className="font-medium">{contactTitle(item)}</span>
        {item.outcome && (
          <span className="text-muted-foreground">
            {" · "}
            {CALL_OUTCOME_LABEL[item.outcome]}
          </span>
        )}
        {item.by && <span className="text-muted-foreground"> · logged by {item.by}</span>}
      </p>
      {item.note && <p className="whitespace-pre-wrap">{item.note}</p>}
      {canRemove &&
        (confirming ? (
          <div className="flex items-center gap-2">
            <span className="text-xs">Remove this from the history?</span>
            <Button size="xs" variant="destructive" disabled={removing} onClick={remove}>
              {removing ? "Removing…" : "Remove"}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setConfirming(false)}>
              Keep
            </Button>
          </div>
        ) : (
          <div>
            <Button size="xs" variant="ghost" onClick={() => setConfirming(true)}>
              Remove
            </Button>
          </div>
        ))}
    </div>
  );
}

const DIRECTIONS: { value: ContactDirection; label: string }[] = [
  { value: "outbound", label: "We got in touch" },
  { value: "inbound", label: "They got in touch" },
];

/** Logs a call or other contact. Times are the business's, not the browser's. */
function LogContactForm({
  base,
  headers,
  timeZone,
  onDone,
}: {
  base: string;
  headers: Record<string, string>;
  timeZone: string;
  onDone: (logged: boolean) => void;
}) {
  const noteId = useId();
  const [now] = useState(() => toLocal(Date.now(), timeZone));
  const [channel, setChannel] = useState<ContactChannel>("call");
  const [direction, setDirection] = useState<ContactDirection>("outbound");
  const [outcome, setOutcome] = useState<CallOutcome | "">("reached");
  const [date, setDate] = useState(now.date);
  const [time, setTime] = useState(clock(now.minutes));
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setPending(true);
    setError(null);
    try {
      await apiFetch<{ id: string }>(base, {
        method: "POST",
        headers,
        json: {
          channel,
          direction,
          ...(channel === "call" && outcome ? { outcome } : {}),
          ...(note.trim() ? { note } : {}),
          ...(date && time
            ? { contactedAt: fromLocal(date, minutesOf(time), timeZone).toISOString() }
            : {}),
        },
      });
      toast.success("Added to the history.");
      onDone(true);
    } catch (problem) {
      setError(message(problem, "It wasn't logged."));
      setPending(false);
    }
  };

  return (
    <form
      noValidate
      aria-label="Log a call or contact"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="flex flex-col gap-3 rounded-lg border p-3"
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField
          label="How"
          value={channel}
          options={CONTACT_CHANNELS.map((c) => ({ value: c, label: CONTACT_CHANNEL_LABEL[c] }))}
          onChange={(e) => setChannel(e.target.value as ContactChannel)}
        />
        <SelectField
          label="Who started it"
          value={direction}
          options={DIRECTIONS}
          onChange={(e) => setDirection(e.target.value as ContactDirection)}
        />
        {channel === "call" && (
          <SelectField
            label="How it went"
            value={outcome}
            options={[
              ...CALL_OUTCOMES.map((o) => ({ value: o, label: CALL_OUTCOME_LABEL[o] })),
              { value: "", label: "Not saying" },
            ]}
            onChange={(e) => setOutcome(e.target.value as CallOutcome | "")}
          />
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField
          label="Date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <FormField
          label="Time"
          type="time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={noteId}>Note</Label>
        <textarea
          id={noteId}
          rows={2}
          maxLength={CONTACT_NOTE_MAX_LENGTH}
          value={note}
          placeholder="What it was about"
          onChange={(e) => setNote(e.target.value)}
          className={TEXTAREA}
        />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Add to history"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => onDone(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
