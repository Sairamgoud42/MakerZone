import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { listModulePrices, listPlans, type AdminPlan } from "@/modules/saas/server";

import { humanise } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";
import { NewPlanForm, PriceEditor } from "./plan-forms";

export const metadata: Metadata = { title: "Plans" };

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

function priceText(plan: AdminPlan) {
  if (plan.isCustom) return "Custom pricing";
  if (plan.prices.length === 0) return "No price";
  return plan.prices
    .map((p) => `${rupees.format(p.amount)}/${p.billingCycle === "monthly" ? "mo" : "yr"}`)
    .join(" · ");
}

async function Plans() {
  const ctx = await requireAdminPage();
  const [plans, modulePrices] = await Promise.all([
    listPlans(ctx.client),
    listModulePrices(ctx.client),
  ]);
  const editable = ctx.role === "super_admin";
  const moduleNames = new Map(modulePrices.map((m) => [m.key, m.name]));

  return (
    <>
      <div className="grid gap-3 md:grid-cols-2">
        {plans.map((plan) => (
          <article key={plan.key} className="flex flex-col gap-2 rounded-lg border bg-card p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-heading text-base font-semibold">
                  <Link href={`/plans/${plan.key}`} className="hover:underline">
                    {plan.name}
                  </Link>{" "}
                  <span className="font-mono text-xs font-normal text-muted-foreground">
                    {plan.key}
                  </span>
                </h2>
                <p className="text-xs text-muted-foreground">
                  {[
                    plan.isActive ? "Active" : "Inactive",
                    plan.isPublic ? "public" : "hidden",
                    `${plan.trialDays}-day trial`,
                    `${plan.subscribers} subscriber${plan.subscribers === 1 ? "" : "s"}`,
                  ].join(" · ")}
                </p>
              </div>
              <Link
                href={`/plans/${plan.key}`}
                className="text-sm text-muted-foreground hover:text-foreground"
              >
                {editable ? "Edit" : "View"}
              </Link>
            </div>
            <p className="text-sm tabular-nums">{priceText(plan)}</p>
            <p className="text-sm text-muted-foreground">
              {plan.modules.length === 0
                ? "Core modules only"
                : plan.modules.map((key) => moduleNames.get(key) ?? key).join(", ")}
            </p>
          </article>
        ))}
      </div>

      {editable && (
        <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <h2 className="font-heading text-base font-semibold">New plan</h2>
          <NewPlanForm />
        </section>
      )}

      <section className="flex flex-col gap-3">
        <div>
          <h2 className="font-heading text-lg font-semibold">Add-on module prices</h2>
          <p className="text-sm text-muted-foreground">
            What a business pays to add a module its plan does not include (GST-exclusive). Leave
            empty to not sell it separately.
          </p>
        </div>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Module
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Monthly
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Yearly
                </th>
              </tr>
            </thead>
            <tbody>
              {modulePrices.map((m) => (
                <tr key={m.key} className="border-t">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    {m.name}
                    <div className="text-xs text-muted-foreground">
                      {humanise(m.kind)}
                      {m.isActive ? "" : " · switched off"}
                    </div>
                  </th>
                  {(["monthly", "yearly"] as const).map((cycle) => {
                    const current = m.prices.find((p) => p.billingCycle === cycle)?.amount ?? null;
                    return (
                      <td key={cycle} className="px-3 py-2">
                        {editable ? (
                          <PriceEditor
                            target={m.key}
                            kind="module"
                            cycle={cycle}
                            current={current}
                          />
                        ) : current === null ? (
                          "—"
                        ) : (
                          rupees.format(current)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

export default function PlansPage() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-10">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Plans</h1>
        <p className="text-sm text-muted-foreground">
          Prices are GST-exclusive and versioned: a change starts a new price and keeps the old one
          as history.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Plans />
      </Suspense>
    </div>
  );
}
