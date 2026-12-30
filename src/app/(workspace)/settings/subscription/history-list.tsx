import { History } from "lucide-react";

import { EmptyState } from "@/components/shared/empty-state";
import { formatMoney } from "@/modules/core";
import type { HistoryActor, HistoryEntry, HistoryMoment } from "@/modules/subscriptions";

import { DocumentLink, methodLabel, REFUND_STATUS } from "./documents";

const STATUS_LABEL: Record<string, string> = {
  trialing: "free trial",
  active: "active",
  past_due: "payment due",
  grace: "grace period",
  read_only: "read-only",
  suspended: "suspended",
  expired: "expired",
  closed: "closed",
};
const statusLabel = (status: string | null) =>
  status ? (STATUS_LABEL[status] ?? status.replace(/_/g, " ")) : "none";
const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "the Growth plan (monthly)" */
const planName = (entry: HistoryEntry) =>
  `the ${entry.plan ?? "same"} plan${entry.billingCycle ? ` (${entry.billingCycle})` : ""}`;

/** Dates in the business's time zone (India time if it isn't a valid one). */
function formatters(timeZone: string) {
  try {
    return {
      date: new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone }),
      dateTime: new Intl.DateTimeFormat("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone,
      }),
    };
  } catch {
    return formatters("Asia/Kolkata");
  }
}

/** Who made the changes of a moment. */
export function actorText(actor: HistoryActor): string {
  switch (actor.kind) {
    case "member":
      return actor.isYou ? "By you" : `By ${actor.name ?? "a team member"}`;
    case "makerzone":
      return "By MakerZone";
    case "automatic":
      return "Automatic";
  }
}

/** One change, as a sentence. date formats a date in the business's time zone. */
export function describeEntry(entry: HistoryEntry, date: (iso: string) => string): string {
  const money = entry.amount !== null ? formatMoney(entry.amount, entry.currency ?? "INR") : null;
  const until = entry.until ? date(entry.until) : null;
  const planChange =
    entry.previousPlan && entry.plan ? `Plan: ${entry.previousPlan} → ${entry.plan}.` : null;

  switch (entry.type) {
    case "created":
      return entry.toStatus === "trialing"
        ? `Subscription started on the ${entry.plan ?? "trial"} plan, with a free trial.`
        : `Subscription started on ${planName(entry)}.`;
    case "status_changed":
      return [
        `Status: ${capitalise(statusLabel(entry.fromStatus))} → ${statusLabel(entry.toStatus)}.`,
        planChange,
      ]
        .filter(Boolean)
        .join(" ");
    case "plan_changed":
      return planChange ?? (entry.plan ? `Plan: ${entry.plan}.` : "Plan changed.");
    case "cancel_scheduled":
      return "Cancelled: the plan ends when the period paid for ends.";
    case "cancel_undone":
      return "Cancellation undone: the plan continues.";
    case "plan_assigned":
      return `Plan set to ${planName(entry)}${until ? `, paid until ${until}` : ""}.`;
    case "trial_extended":
      return until ? `Free trial extended to ${until}.` : "Free trial extended.";
    case "comped":
      return until ? `Free days added: paid until ${until}.` : "Free days added.";
    case "addon_added":
      return `Add-on added: ${entry.module ?? "a module"}.`;
    case "addon_removed":
      return `Add-on removed: ${entry.module ?? "a module"}.`;
    case "payment_received":
      return `${entry.renewal ? "Renewal payment" : "Payment"} of ${money ?? "—"} received${
        entry.method ? ` (${methodLabel(entry.method)})` : ""
      }${until ? `, paid until ${until}` : ""}.`;
    case "refund": {
      const status = entry.status ? REFUND_STATUS[entry.status] : undefined;
      return `Refund of ${money ?? "—"} for the unused days of the plan you upgraded from.${
        status ? ` ${status}.` : ""
      }`;
    }
    case "change_scheduled": {
      const price = money
        ? `: ${money} a ${entry.billingCycle === "yearly" ? "year" : "month"} with GST`
        : "";
      const outcome =
        entry.status === "paid"
          ? " It has started."
          : entry.status === "cancelled"
            ? " It was cancelled."
            : "";
      return `Change to ${planName(entry)} scheduled for ${until ?? "the end of the period"}${price}.${outcome}`;
    }
    default:
      return `${capitalise(entry.type.replace(/[._]/g, " "))}.`;
  }
}

/**
 * The subscription history (Task 9.8): one row per moment, newest first, with
 * when, who, what changed, and the invoice or credit note.
 */
export function HistoryList({ moments, timezone }: { moments: HistoryMoment[]; timezone: string }) {
  if (moments.length === 0) {
    return <EmptyState icon={History}>No changes yet.</EmptyState>;
  }
  const { date, dateTime } = formatters(timezone);
  const day = (iso: string) => date.format(new Date(iso));
  return (
    <ol className="flex flex-col divide-y rounded-xl border bg-card">
      {moments.map((moment) => (
        <li key={moment.at} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:gap-6">
          <div className="flex shrink-0 flex-col text-sm sm:w-48">
            <time dateTime={moment.at} className="tabular-nums">
              {dateTime.format(new Date(moment.at))}
            </time>
            <span className="text-xs text-muted-foreground">{actorText(moment.actor)}</span>
          </div>
          <ul className="flex flex-col gap-1 text-sm">
            {moment.entries.map((entry, index) => (
              <li key={`${entry.type}:${index}`}>
                {describeEntry(entry, day)}
                {entry.document ? (
                  <>
                    {" "}
                    {entry.type === "refund" ? "Credit note" : "Invoice"}{" "}
                    <DocumentLink
                      doc={entry.document}
                      kind={entry.type === "refund" ? "Credit note" : "Invoice"}
                    />
                  </>
                ) : (
                  entry.type === "payment_received" &&
                  (entry.amount ?? 0) > 0 && (
                    <span className="text-muted-foreground"> Invoice being prepared.</span>
                  )
                )}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}
