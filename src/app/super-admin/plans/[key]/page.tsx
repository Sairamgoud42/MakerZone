import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { SectionCard } from "@/components/shared/section-card";
import { PageHeader } from "@/components/shared/page-header";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { moduleRegistry } from "@/modules/registry";
import { listModulePrices, listPlans } from "@/modules/saas/server";

import { requireAdminPage } from "../../_lib/require-admin";
import {
  AddFeatureForm,
  FeatureRow,
  LimitRow,
  PlanDetailsForm,
  PlanModulesForm,
  PriceEditor,
} from "../plan-forms";

export const metadata: Metadata = { title: "Plan" };

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

/** Every usage metric the registry defines, in registry order. */
const METRICS = Object.values(moduleRegistry).flatMap((m) => m.usageMetrics);

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <SectionCard title={title} description={hint} className="flex flex-col gap-3">
      {children}
    </SectionCard>
  );
}

async function Editor({ params }: { params: Promise<{ key: string }> }) {
  const ctx = await requireAdminPage();
  const { key } = await params;
  const [plans, modules] = await Promise.all([listPlans(ctx.client), listModulePrices(ctx.client)]);
  const plan = plans.find((p) => p.key === key);
  if (!plan) notFound();
  const editable = ctx.role === "super_admin";
  const price = (cycle: "monthly" | "yearly") =>
    plan.prices.find((p) => p.billingCycle === cycle)?.amount ?? null;
  const limit = (metric: string) => plan.limits.find((l) => l.metric === metric);

  return (
    <>
      <PageHeader
        title={
          <>
            {plan.name}{" "}
            <span className="font-mono text-sm font-normal text-muted-foreground">{plan.key}</span>
          </>
        }
        description={
          <>
            {plan.subscribers} live subscription{plan.subscribers === 1 ? "" : "s"}. Changes to
            modules, features and limits apply to them at once.
          </>
        }
        breadcrumbs={[{ label: "Plans", href: "/plans" }]}
      />
      <div className="flex max-w-3xl flex-col gap-6">
        <Section title="Details">
          {editable ? (
            <PlanDetailsForm plan={plan} />
          ) : (
            <p className="text-sm">
              {plan.description ?? "No description."} {plan.trialDays}-day trial · {plan.graceDays}{" "}
              grace days · {plan.readOnlyDays} read-only days.
            </p>
          )}
        </Section>

        <Section title="Prices" hint="GST-exclusive. Leave empty to not offer that billing cycle.">
          {(["monthly", "yearly"] as const).map((cycle) => (
            <div key={cycle} className="flex flex-wrap items-center gap-3">
              <span className="w-20 text-sm capitalize">{cycle}</span>
              {editable ? (
                <PriceEditor target={plan.key} kind="plan" cycle={cycle} current={price(cycle)} />
              ) : (
                <span className="text-sm">
                  {price(cycle) === null ? "—" : rupees.format(price(cycle)!)}
                </span>
              )}
            </div>
          ))}
        </Section>

        <Section title="Modules">
          {editable ? (
            <PlanModulesForm
              planKey={plan.key}
              options={modules.map((m) => ({ key: m.key, name: m.name, isActive: m.isActive }))}
              selected={plan.modules}
            />
          ) : (
            <p className="text-sm">{plan.modules.join(", ") || "Core modules only"}</p>
          )}
        </Section>

        <Section
          title="Limits"
          hint="The warning level shows a banner; the hard limit blocks new records. Empty = no limit."
        >
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[30rem] text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Metric
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Warning at
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Hard limit
                  </th>
                  <th scope="col" className="px-3 py-2">
                    <span className="sr-only">Save</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {METRICS.map((metric) =>
                  editable ? (
                    <LimitRow
                      key={metric.key}
                      planKey={plan.key}
                      metric={metric.key}
                      name={metric.name}
                      soft={limit(metric.key)?.soft ?? null}
                      hard={limit(metric.key)?.hard ?? null}
                    />
                  ) : (
                    <tr key={metric.key} className="border-t">
                      <th scope="row" className="px-3 py-2 text-left font-normal">
                        {metric.name}
                      </th>
                      <td className="px-3 py-2">{limit(metric.key)?.soft ?? "—"}</td>
                      <td className="px-3 py-2">{limit(metric.key)?.hard ?? "Unlimited"}</td>
                      <td />
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        </Section>

        <Section
          title="Features"
          hint="Plan features, as module.feature (e.g. appointments.recurring)."
        >
          {plan.features.length === 0 ? (
            <p className="text-sm text-muted-foreground">No plan features.</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {plan.features.map((f) =>
                editable ? (
                  <FeatureRow
                    key={f.key}
                    planKey={plan.key}
                    feature={f.key}
                    enabled={f.enabled}
                    value={f.value}
                  />
                ) : (
                  <li key={f.key} className="font-mono text-sm">
                    {f.key} {f.enabled ? "on" : "off"}
                  </li>
                ),
              )}
            </ul>
          )}
          {editable && <AddFeatureForm planKey={plan.key} />}
        </Section>
      </div>
    </>
  );
}

export default function PlanPage({ params }: PageProps<"/super-admin/plans/[key]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <Editor params={params} />
      </Suspense>
    </PageContainer>
  );
}
