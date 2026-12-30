import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { SectionCard } from "@/components/shared/section-card";
import { PageHeader } from "@/components/shared/page-header";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { listFlags, listModules, listPlans } from "@/modules/saas/server";

import { FLAG_TYPE_LABEL } from "../../_lib/labels";
import { requireAdminPage } from "../../_lib/require-admin";
import {
  BusinessRuleForm,
  DeleteFlag,
  ExplainForm,
  FlagDetailsForm,
  GlobalRuleForm,
  PlanRuleSelect,
  RemoveBusinessRule,
} from "../flag-forms";

export const metadata: Metadata = { title: "Feature flag" };

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <SectionCard title={title} description={hint} className="flex flex-col gap-3">
      {children}
    </SectionCard>
  );
}

async function Flag({ params }: { params: Promise<{ key: string }> }) {
  const ctx = await requireAdminPage();
  const { key } = await params;
  const [flags, plans, modules] = await Promise.all([
    listFlags(ctx.client),
    listPlans(ctx.client),
    listModules(ctx.client),
  ]);
  const flag = flags.find((f) => f.key === key);
  if (!flag) notFound();
  const editable = ctx.role === "super_admin";

  return (
    <>
      <PageHeader
        title={<span className="font-mono">{flag.key}</span>}
        description={
          <>
            {FLAG_TYPE_LABEL[flag.type]} · {flag.description}
          </>
        }
        breadcrumbs={[{ label: "Feature flags", href: "/flags" }]}
        actions={editable && <DeleteFlag flagKey={flag.key} />}
      />
      <div className="flex max-w-3xl flex-col gap-6">
        {editable && (
          <Section title="Details">
            <FlagDetailsForm
              flagKey={flag.key}
              initial={{
                description: flag.description,
                type: flag.type,
                defaultEnabled: flag.defaultEnabled,
                moduleKey: flag.moduleKey,
              }}
              modules={modules.map((m) => ({ key: m.key, name: m.name }))}
            />
          </Section>
        )}

        <Section
          title="Global rule"
          hint="For every business without a plan or business rule. A rollout % picks a stable share of businesses."
        >
          {editable ? (
            <GlobalRuleForm flagKey={flag.key} current={flag.global} />
          ) : (
            <p className="text-sm">
              {flag.global
                ? `${flag.global.enabled ? "On" : "Off"} for ${flag.global.rolloutPercent ?? 100}%`
                : `No global rule; ${flag.defaultEnabled ? "on" : "off"} by default.`}
            </p>
          )}
        </Section>

        <Section title="Plan rules" hint="Override the global rule for every business on a plan.">
          <div className="flex flex-col gap-2">
            {plans.map((p) => {
              const rule = flag.plans.find((r) => r.planKey === p.key);
              return editable ? (
                <PlanRuleSelect
                  key={p.key}
                  flagKey={flag.key}
                  planKey={p.key}
                  planName={p.name}
                  current={rule ? rule.enabled : null}
                />
              ) : (
                <p key={p.key} className="flex justify-between text-sm">
                  {p.name}
                  <span className="text-muted-foreground">
                    {rule ? (rule.enabled ? "On" : "Off") : "Follows the global rule"}
                  </span>
                </p>
              );
            })}
          </div>
        </Section>

        <Section title="Business rules" hint="Beta lists and opt-outs: win over every other rule.">
          {flag.tenants.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <ul className="flex flex-col divide-y text-sm">
              {flag.tenants.map((t) => (
                <li key={t.tenantId} className="flex items-center justify-between gap-2 py-1.5">
                  <span>
                    <Link href={`/tenants/${t.tenantId}`} className="hover:underline">
                      {t.displayName}
                    </Link>{" "}
                    <span className="text-muted-foreground">
                      {t.slug} · {t.enabled ? "On" : "Off"}
                    </span>
                  </span>
                  {editable && <RemoveBusinessRule flagKey={flag.key} slug={t.slug} />}
                </li>
              ))}
            </ul>
          )}
          {editable && <BusinessRuleForm flagKey={flag.key} />}
        </Section>

        <Section title="Check a business" hint="Is the flag on for it, and which rule decided?">
          <ExplainForm flagKey={flag.key} />
        </Section>
      </div>
    </>
  );
}

export default function FlagPage({ params }: PageProps<"/super-admin/flags/[key]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <Flag params={params} />
      </Suspense>
    </PageContainer>
  );
}
