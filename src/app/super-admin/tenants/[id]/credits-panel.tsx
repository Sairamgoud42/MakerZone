import { SectionCard } from "@/components/shared/section-card";
import type { AdminMessagingCredits } from "@/modules/saas/server";

import { dateTime } from "../../_lib/format";
import { GrantCreditsDialog } from "./credits-form";

const LABEL = { sms: "SMS", whatsapp: "WhatsApp" } as const;
const count = (n: number) => n.toLocaleString("en-IN");

/**
 * The business's SMS and WhatsApp credits (Task 10.5): used once the month's
 * allowance is (see Modules and usage). Super Admins add or take away credits.
 */
export function CreditsPanel({
  tenantId,
  data,
  canChange,
}: {
  tenantId: string;
  data: AdminMessagingCredits;
  canChange: boolean;
}) {
  return (
    <SectionCard
      title="Messaging credits"
      action={canChange && <GrantCreditsDialog tenantId={tenantId} />}
      className="flex flex-col gap-3"
    >
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
        {data.balances.map((b) => (
          <div key={b.channel} className="contents">
            <dt className="text-muted-foreground">{LABEL[b.channel]}</dt>
            <dd className="tabular-nums">
              {count(b.balance)} left · {count(b.usedThisMonth)} used this month
            </dd>
          </div>
        ))}
      </dl>
      {data.grants.length === 0 ? (
        <p className="text-sm text-muted-foreground">No credits added yet.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm" aria-label="Credits added and taken away">
          {data.grants.map((g) => (
            <li key={g.id} className="flex flex-wrap justify-between gap-x-4">
              <span className="min-w-0">
                {g.amount > 0 ? "+" : "−"}
                {count(Math.abs(g.amount))} {LABEL[g.channel]}{" "}
                <span className="text-muted-foreground">
                  {g.by ?? "MakerZone"} · “{g.reason}”
                </span>
              </span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {dateTime.format(new Date(g.createdAt))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
