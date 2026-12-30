import type { AdminEntitlements } from "@/modules/saas/server";

import { SectionCard } from "@/components/shared/section-card";
import { formatUsage, UsageMeter } from "@/components/shared/usage-meter";
import { date, humanise } from "../../_lib/format";
import { OverrideDialog, RemoveOverride } from "./override-forms";

const SOURCE: Record<string, string> = {
  core: "Always on",
  plan: "In the plan",
  addon: "Add-on",
  dependency: "Needed by another module",
};

const limitText = (soft: number | null, hard: number | null, unit: string) =>
  [
    soft === null ? null : `warn ${formatUsage(soft, unit)}`,
    hard === null ? "no hard limit" : `max ${formatUsage(hard, unit)}`,
  ]
    .filter(Boolean)
    .join(" · ");

/** What the business can use and how much of it (Task 4.7). */
export function EntitlementsPanel({
  tenantId,
  data,
  canChange,
}: {
  tenantId: string;
  data: AdminEntitlements;
  canChange: boolean;
}) {
  const limited = data.limits.filter((l) => l.plan || l.override || l.effective || l.used > 0);

  return (
    <div className="lg:col-span-2">
      <SectionCard title="Modules and usage" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <h3 className="text-sm font-medium">Modules it can use</h3>
          {data.modules.length === 0 ? (
            <p className="text-sm text-muted-foreground">None (no live subscription).</p>
          ) : (
            <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              {data.modules.map((m) => (
                <li key={m.key} className="flex justify-between gap-2">
                  <span>{m.name}</span>
                  <span className="text-muted-foreground">
                    {SOURCE[m.source] ?? humanise(m.source)}
                    {m.enabled ? "" : " · turned off by the business"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <h3 className="text-sm font-medium">Limits</h3>
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Metric
                  </th>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Used
                  </th>
                  <th scope="col" className="px-2 py-1.5 font-medium">
                    Limit
                  </th>
                  {canChange && (
                    <th scope="col" className="px-2 py-1.5">
                      <span className="sr-only">Override</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {limited.map((l) => {
                  const enforced = l.effective ?? { soft: null, hard: null };
                  const override = l.override;
                  return (
                    <tr key={l.metric} className="border-t align-top">
                      <th scope="row" className="px-2 py-2 text-left font-normal">
                        {l.name}
                        {l.type === "period" && (
                          <div className="text-xs text-muted-foreground">this month</div>
                        )}
                      </th>
                      <td className="px-2 py-2">
                        <UsageMeter
                          used={l.used}
                          soft={enforced.soft}
                          hard={enforced.hard}
                          unit={l.unit}
                        />
                      </td>
                      <td className="px-2 py-2">
                        {override?.active ? (
                          <>
                            <div>{limitText(override.soft, override.hard, l.unit)}</div>
                            <div className="text-xs text-muted-foreground">
                              Override
                              {override.expiresAt
                                ? ` until ${date.format(new Date(override.expiresAt))}`
                                : ""}{" "}
                              · “{override.reason}”
                              {override.createdByEmail ? ` · ${override.createdByEmail}` : ""}
                            </div>
                            {l.plan && (
                              <div className="text-xs text-muted-foreground">
                                Plan: {limitText(l.plan.soft, l.plan.hard, l.unit)}
                              </div>
                            )}
                          </>
                        ) : l.plan ? (
                          <>
                            <div>{limitText(l.plan.soft, l.plan.hard, l.unit)}</div>
                            <div className="text-xs text-muted-foreground">
                              From the plan{override ? " (an override has expired)" : ""}
                            </div>
                          </>
                        ) : (
                          <span className="text-muted-foreground">Unlimited</span>
                        )}
                      </td>
                      {canChange && (
                        <td className="px-2 py-2 text-right">
                          <OverrideDialog
                            tenantId={tenantId}
                            metric={l.metric}
                            name={l.name}
                            current={override}
                          />
                          {override && (
                            <RemoveOverride tenantId={tenantId} metric={l.metric} name={l.name} />
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
