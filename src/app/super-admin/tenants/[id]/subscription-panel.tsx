import { SectionCard } from "@/components/shared/section-card";
import type { AdminSubscription } from "@/modules/saas/server";

import { SubscriptionStatusBadge } from "../../_components/status-badge";
import { date, dateTime, humanise } from "../../_lib/format";
import { AddAddon, AssignPlan, CompDays, ExtendTrial, RemoveAddon } from "./subscription-forms";

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

const EVENT_LABEL: Record<string, string> = {
  created: "Subscription started",
  status_changed: "Status changed",
  plan_changed: "Plan changed",
  plan_assigned: "Plan assigned",
  trial_extended: "Trial extended",
  comped: "Free days given",
  addon_added: "Add-on added",
  addon_removed: "Add-on removed",
  cancel_scheduled: "Cancellation scheduled",
  cancel_undone: "Cancellation undone",
};

/** The subscription card on a business's admin page: state, add-ons, changes, history. */
export function SubscriptionPanel({
  tenantId,
  data,
  canChange,
}: {
  tenantId: string;
  data: AdminSubscription;
  canChange: boolean;
}) {
  const sub = data.subscription;
  const live = sub && !["expired", "closed"].includes(sub.status);
  const planNames = new Map(data.plans.map((p) => [p.key, p.name]));
  const addonNames = new Map(data.addons.map((a) => [a.key, a.name]));
  const addons = data.items.filter((i) => i.type === "module");
  const planItem = data.items.find((i) => i.type === "plan");

  return (
    <div className="lg:col-span-2">
      <SectionCard title="Subscription" className="flex flex-col gap-4">
        {canChange && (
          <div className="flex flex-wrap gap-2">
            <AssignPlan
              tenantId={tenantId}
              plans={data.plans}
              current={live ? { planKey: sub.planKey, billingCycle: sub.billingCycle } : null}
            />
            {live && sub.status === "trialing" && <ExtendTrial tenantId={tenantId} />}
            {live && sub.status !== "trialing" && <CompDays tenantId={tenantId} />}
            {live && (
              <AddAddon
                tenantId={tenantId}
                options={data.addons.filter((a) => !addons.some((i) => i.key === a.key))}
              />
            )}
          </div>
        )}

        {sub ? (
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[max-content_1fr_max-content_1fr]">
            <dt className="text-muted-foreground">Plan</dt>
            <dd>
              {planNames.get(sub.planKey) ?? sub.planKey} ({sub.billingCycle})
              {planItem ? ` · ${rupees.format(planItem.unitAmount)}` : ""}
            </dd>
            <dt className="text-muted-foreground">Status</dt>
            <dd>
              <SubscriptionStatusBadge status={sub.status} />
            </dd>
            <dt className="text-muted-foreground">
              {sub.status === "trialing" ? "Trial ends" : "Period ends"}
            </dt>
            <dd>
              {date.format(
                new Date(
                  sub.status === "trialing" && sub.trialEndsAt
                    ? sub.trialEndsAt
                    : sub.currentPeriodEnd,
                ),
              )}
            </dd>
            <dt className="text-muted-foreground">Billing</dt>
            <dd>{sub.provider === "manual" ? "Manual (offline)" : humanise(sub.provider)}</dd>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">No subscription yet.</p>
        )}

        <div className="flex flex-col gap-1.5">
          <h3 className="text-sm font-medium">Add-ons</h3>
          {addons.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {addons.map((a) => (
                <li key={a.key} className="flex items-center justify-between gap-2">
                  <span>
                    {addonNames.get(a.key) ?? a.key}{" "}
                    <span className="text-muted-foreground">{rupees.format(a.unitAmount)}</span>
                  </span>
                  {canChange && live && (
                    <RemoveAddon
                      tenantId={tenantId}
                      moduleKey={a.key}
                      name={addonNames.get(a.key) ?? a.key}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <h3 className="text-sm font-medium">History</h3>
          {data.events.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes yet.</p>
          ) : (
            <ol className="flex flex-col divide-y text-sm">
              {data.events.map((e, index) => (
                <li key={index} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                  <span>
                    {EVENT_LABEL[e.type] ?? humanise(e.type)}
                    {e.type === "status_changed" && e.fromStatus
                      ? `: ${humanise(e.fromStatus)} → ${humanise(e.toStatus)}`
                      : ""}
                    {e.reason && <span className="text-muted-foreground"> · “{e.reason}”</span>}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {e.actorEmail ? `${e.actorEmail} · ` : ""}
                    {dateTime.format(new Date(e.at))}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </SectionCard>
    </div>
  );
}
