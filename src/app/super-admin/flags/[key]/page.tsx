import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { listFlags, listModules, listPlans } from "@/modules/saas/server";

import { requireAdminPage } from "../../_lib/require-admin";
import {
  BusinessRuleForm,
  DeleteFlag,
  ExplainForm,
  FlagDetailsForm,
  GlobalRuleForm,
  PlanRuleSelect,
  RemoveBusinessRule,
  TYPE_LABEL,
} from "../flag-forms";

export const metadata: Metadata = { title: "Feature flag" };

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div>
        <h2 className="font-heading text-base font-semibold">{title}</h2>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-mono text-xl font-semibold">{flag.key}</h1>
          <p className="text-sm text-muted-foreground">
            {TYPE_LABEL[flag.type]} · {flag.description}
          </p>
        </div>
        {editable && <DeleteFlag flagKey={flag.key} />}
      </div>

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
          <ul className="flex flex-col gap-1 text-sm">
            {flag.tenants.map((t) => (
              <li key={t.tenantId} className="flex items-center justify-between gap-2">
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
    </>
  );
}

export default function FlagPage({ params }: PageProps<"/super-admin/flags/[key]">) {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-6 py-10">
      <Link href="/flags" className="text-sm text-muted-foreground hover:text-foreground">
        ← Feature flags
      </Link>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Flag params={params} />
      </Suspense>
    </div>
  );
}
