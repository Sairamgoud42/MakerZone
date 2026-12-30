import { LifeBuoy, NotebookPen, UserRound } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  ADMIN_TICKET_STATUS_LABEL,
  TICKET_PRIORITY_LABEL,
  TICKET_STATUS_LABEL,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type TicketEvent,
  type TicketMessage,
  type TicketPriority,
  type TicketStatus,
} from "@/modules/support";

import type { TicketSide } from "./ticket-status";

const isStatus = (v: string | null): v is TicketStatus =>
  v !== null && (TICKET_STATUSES as readonly string[]).includes(v);
const isPriority = (v: string | null): v is TicketPriority =>
  v !== null && (TICKET_PRIORITIES as readonly string[]).includes(v);

/** One line of the history, in words. */
export function eventText(e: TicketEvent, side: TicketSide): string {
  const statusLabel = side === "member" ? TICKET_STATUS_LABEL : ADMIN_TICKET_STATUS_LABEL;
  const by = e.actorType === "support" ? (side === "member" ? "MakerZone support" : "Support") : "";
  switch (e.event) {
    case "created":
      return "Ticket opened";
    case "status":
      if (e.to === "closed") return by ? `${by} closed it` : "Closed";
      if (e.to === "resolved") return by ? `${by} marked it resolved` : "Marked resolved";
      return `Now: ${isStatus(e.to) ? statusLabel[e.to] : e.to}`;
    case "priority":
      return `Priority: ${isPriority(e.from) ? TICKET_PRIORITY_LABEL[e.from] : e.from} → ${
        isPriority(e.to) ? TICKET_PRIORITY_LABEL[e.to] : e.to
      }`;
    case "assigned":
      return e.to ? `Assigned to ${e.to}` : "Unassigned";
    case "rated":
      return `Rated ${e.to} of 5`;
  }
}

type Entry =
  | { kind: "message"; at: string; message: TicketMessage }
  | { kind: "event"; at: string; event: TicketEvent };

/**
 * The conversation and what happened, in order. The business never gets
 * internal notes (the database leaves them out); support sees them marked.
 */
export function TicketThread({
  messages,
  events,
  side,
  timeZone,
}: {
  messages: readonly TicketMessage[];
  events: readonly TicketEvent[];
  side: TicketSide;
  timeZone: string;
}) {
  const when = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  const entries: Entry[] = [
    ...messages.map((m): Entry => ({ kind: "message", at: m.createdAt, message: m })),
    // "Opened" is the first message itself.
    ...events
      .filter((e) => e.event !== "created")
      .map((e): Entry => ({ kind: "event", at: e.createdAt, event: e })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <ol aria-label="Conversation" className="flex flex-col gap-3">
      {entries.map((entry, i) => {
        if (entry.kind === "event") {
          return (
            <li
              key={`e-${i}`}
              className="flex flex-wrap items-center justify-center gap-x-2 text-xs text-muted-foreground"
            >
              <span>{eventText(entry.event, side)}</span>
              <time dateTime={entry.at}>{when.format(new Date(entry.at))}</time>
            </li>
          );
        }
        const m = entry.message;
        const fromSupport = m.authorType === "support";
        const Icon = m.isInternal ? NotebookPen : fromSupport ? LifeBuoy : UserRound;
        return (
          <li
            key={m.id}
            className={cn(
              "flex flex-col gap-2 rounded-xl border p-3",
              m.isInternal
                ? "border-dashed border-warning/50 bg-warning/5"
                : fromSupport
                  ? "bg-primary/5"
                  : "bg-card",
            )}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <Icon aria-hidden className="size-4 text-muted-foreground" />
              <span className="font-medium">
                {m.authorName ?? (fromSupport ? "MakerZone support" : "Someone who left")}
              </span>
              {m.isInternal && (
                <span className="text-xs font-medium text-warning">
                  Internal note: the business doesn&apos;t see this
                </span>
              )}
              <time dateTime={m.createdAt} className="ml-auto text-xs text-muted-foreground">
                {when.format(new Date(m.createdAt))}
              </time>
            </div>
            <p className="text-sm wrap-break-word whitespace-pre-wrap">{m.body}</p>
          </li>
        );
      })}
    </ol>
  );
}
