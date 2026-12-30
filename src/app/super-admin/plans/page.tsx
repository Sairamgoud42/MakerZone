import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/shared/section-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { PageHeader } from "@/components/shared/page-header";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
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
          <article
            key={plan.key}
            className="flex flex-col gap-2 rounded-xl border bg-card p-4 shadow-xs"
          >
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
                <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <StatusBadge tone={plan.isActive ? "success" : "neutral"}>
                    {plan.isActive ? "Active" : "Inactive"}
                  </StatusBadge>
                  <StatusBadge tone="neutral">{plan.isPublic ? "Public" : "Hidden"}</StatusBadge>
                  {[
                    `${plan.trialDays}-day trial`,
                    `${plan.subscribers} subscriber${plan.subscribers === 1 ? "" : "s"}`,
                  ].join(" · ")}
                </p>
              </div>
              <Button asChild variant="outline" size="sm">
                <Link href={`/plans/${plan.key}`}>
                  {editable ? "Edit" : "View"}
                  <span className="sr-only"> {plan.name}</span>
                </Link>
              </Button>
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
        <SectionCard title="New plan">
          <NewPlanForm />
        </SectionCard>
      )}

      <section className="flex flex-col gap-3">
        <div>
          <h2 className="font-heading text-lg font-semibold">Add-on module prices</h2>
          <p className="text-sm text-muted-foreground">
            What a business pays to add a module its plan does not include (GST-exclusive). Leave
            empty to not sell it separately.
          </p>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Module</TableHead>
              <TableHead scope="col">Monthly</TableHead>
              <TableHead scope="col">Yearly</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {modulePrices.map((m) => (
              <TableRow key={m.key}>
                <th scope="row" className="px-4 py-2.5 text-left font-normal">
                  {m.name}
                  <div className="text-xs text-muted-foreground">
                    {humanise(m.kind)}
                    {m.isActive ? "" : " · switched off"}
                  </div>
                </th>
                {(["monthly", "yearly"] as const).map((cycle) => {
                  const current = m.prices.find((p) => p.billingCycle === cycle)?.amount ?? null;
                  return (
                    <TableCell key={cycle}>
                      {editable ? (
                        <PriceEditor target={m.key} kind="module" cycle={cycle} current={current} />
                      ) : current === null ? (
                        "—"
                      ) : (
                        rupees.format(current)
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </>
  );
}

export default function PlansPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Plans"
        description={
          <>
            Prices are GST-exclusive and versioned: a change starts a new price and keeps the old
            one as history.
          </>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <Plans />
      </Suspense>
    </PageContainer>
  );
}
