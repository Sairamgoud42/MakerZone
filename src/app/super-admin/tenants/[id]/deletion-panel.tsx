import type { ReactNode } from "react";

import { SectionCard } from "@/components/shared/section-card";
import {
  ACCOUNT_DELETION_STATUS_LABEL,
  DELETION_EVENT_LABEL,
  type AdminAccountDeletion,
  type DeletionAuditEntry,
} from "@/modules/privacy";

import { date, dateTime, humanise } from "../../_lib/format";
import { CancelDeletionDialog } from "./deletion-cancel";

const total = (counts: Record<string, number>) =>
  Object.values(counts).reduce((sum, n) => sum + n, 0);

function step(e: DeletionAuditEntry): string {
  const what = e.entity ? ` · ${e.entity}${e.rows !== null ? ` (${e.rows})` : ""}` : "";
  const why = typeof e.details.reason === "string" ? ` · “${e.details.reason}”` : "";
  return `${DELETION_EVENT_LABEL[e.event]}${what}${why}`;
}

function who(e: DeletionAuditEntry): string {
  if (e.actorType === "system") return "the job";
  return e.actor ?? humanise(e.actorType);
}

/** The business's account deletion (Task 12.7): where it is, and its deletion audit. */
export function DeletionPanel({
  tenantId,
  data,
  canChange,
}: {
  tenantId: string;
  data: AdminAccountDeletion;
  canChange: boolean;
}) {
  const d = data.deletion;
  const facts: [string, ReactNode][] = d
    ? [
        ["Status", ACCOUNT_DELETION_STATUS_LABEL[d.status]],
        [
          "Asked for",
          `${dateTime.format(new Date(d.requestedAt))}${d.requestedBy ? ` by ${d.requestedBy}` : ""}`,
        ],
        ["Reason", d.reason],
        ["Deletes on", dateTime.format(new Date(d.scheduledFor))],
        ...(d.cancelledAt
          ? ([
              [
                "Cancelled",
                `${dateTime.format(new Date(d.cancelledAt))}${d.cancelledBy ? ` by ${d.cancelledBy}` : ""}`,
              ],
            ] as [string, ReactNode][])
          : []),
        ...(d.status === "deleting"
          ? ([
              ["Stage", `${humanise(d.stage)} · attempt ${d.attempts}`],
              ["Last error", d.lastError],
            ] as [string, ReactNode][])
          : []),
        ...(d.completedAt
          ? ([
              ["Deleted", dateTime.format(new Date(d.completedAt))],
              ["Removed", `${total(d.summary.deleted)} rows · ${total(d.summary.files)} files`],
              [
                "Records kept",
                `${total(d.summary.kept)} rows${d.retainUntil ? ` until ${date.format(new Date(d.retainUntil))}` : ""}`,
              ],
            ] as [string, ReactNode][])
          : []),
      ]
    : [];

  return (
    <SectionCard title="Deletion" className="flex flex-col gap-3">
      {d ? (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value ?? "—"}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">Its owners haven&apos;t asked to delete it.</p>
      )}
      {d?.status === "scheduled" && canChange && <CancelDeletionDialog tenantId={tenantId} />}
      {data.history.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            Deletion audit ({data.history.length} {data.history.length === 1 ? "step" : "steps"})
          </summary>
          <ul className="mt-2 flex max-h-80 flex-col divide-y overflow-y-auto">
            {data.history.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                <span>
                  {step(e)} <span className="text-muted-foreground">{who(e)}</span>
                </span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {dateTime.format(new Date(e.performedAt))}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </SectionCard>
  );
}
