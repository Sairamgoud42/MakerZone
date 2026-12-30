import type { Metadata } from "next";
import {
  BadgeCheck,
  CreditCard,
  IndianRupee,
  TrendingDown,
  TrendingUp,
  UserRound,
} from "lucide-react";
import { Suspense } from "react";

import { SectionCard } from "@/components/shared/section-card";
import { EmptyState } from "@/components/shared/empty-state";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { formatMoney } from "@/modules/core";
import { getRevenue } from "@/modules/saas/server";

import { MonthlyBars } from "../_components/monthly-bars";
import { indiaDateTime, monthLabel, rupees } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";

export const metadata: Metadata = { title: "Revenue" };

const MONTHS = 12;
const number = new Intl.NumberFormat("en-IN");
const percent = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 1 });

/** Signed in, platform admin, MFA passed (else sign in / verify / 404); Super Admins only (§15.3). */
async function Revenue() {
  const ctx = await requireAdminPage();
  if (ctx.role !== "super_admin") {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        Revenue analytics are for Super Admins. Payments are on the Payments page.
      </p>
    );
  }
  const r = await getRevenue(ctx.client, { months: MONTHS });
  const invoiced = r.months.reduce((sum, m) => sum + m.revenue, 0);
  const newest = [...r.months].reverse();

  return (
    <div className="flex flex-col gap-8">
      <p className="text-sm text-muted-foreground">
        Updated {indiaDateTime.format(new Date(r.generatedAt))} · amounts in rupees, GST-exclusive
        unless said otherwise.
      </p>

      <section aria-labelledby="now" className="flex flex-col gap-3">
        <h2 id="now" className="font-heading text-lg font-semibold">
          Now
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard
            label="MRR"
            icon={IndianRupee}
            value={rupees.format(r.mrr)}
            note="What paying plans are charged a month, add-ons included"
          />
          <StatCard icon={TrendingUp} label="ARR" value={rupees.format(r.arr)} note="MRR × 12" />
          <StatCard
            label="Paying businesses"
            icon={BadgeCheck}
            value={number.format(r.paying)}
            note="Active, past due or in grace, at a price above 0"
          />
          <StatCard
            label="ARPU"
            icon={UserRound}
            value={r.arpu === null ? null : rupees.format(r.arpu)}
            note="MRR per paying business"
          />
          <StatCard
            label="Churn (30 days)"
            icon={TrendingDown}
            value={r.churn.rate30d === null ? null : percent.format(r.churn.rate30d)}
            note={`${number.format(r.churn.churned30d)} stopped paying · ${rupees.format(
              r.churn.lostMrr30d,
            )} MRR lost`}
          />
          <StatCard
            label="Failed payments (30 days)"
            icon={CreditCard}
            value={number.format(r.failedPayments30d)}
            status={r.failedPayments30d > 0 ? "warning" : undefined}
            note="Renewals that failed or didn't arrive"
          />
        </div>
      </section>

      <section aria-labelledby="months" className="flex flex-col gap-3">
        <h2 id="months" className="font-heading text-lg font-semibold">
          By month
        </h2>
        <MonthlyBars
          title="Revenue invoiced per month (GST-exclusive)"
          points={r.months.map((m) => ({
            month: m.month,
            value: m.revenue,
            display: formatMoney(m.revenue),
          }))}
          summary={`Last ${r.months.length} months · ${rupees.format(invoiced)} in all`}
        />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Month</TableHead>
              <TableHead scope="col" className="text-right">
                Payments
              </TableHead>
              <TableHead scope="col" className="text-right">
                Collected
                <span className="block text-xs font-normal">GST included</span>
              </TableHead>
              <TableHead scope="col" className="text-right">
                Refunded
              </TableHead>
              <TableHead scope="col" className="text-right">
                Revenue
                <span className="block text-xs font-normal">invoiced, less credit notes</span>
              </TableHead>
              <TableHead scope="col" className="text-right">
                GST
              </TableHead>
              <TableHead scope="col" className="text-right">
                New paying
              </TableHead>
              <TableHead scope="col" className="text-right">
                Stopped
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {newest.map((m) => (
              <TableRow key={m.month} className="tabular-nums">
                <th scope="row" className="px-4 py-2.5 text-left font-normal">
                  {monthLabel(m.month)}
                </th>
                <TableCell className="text-right">{number.format(m.payments)}</TableCell>
                <TableCell className="text-right">{formatMoney(m.collected)}</TableCell>
                <TableCell className="text-right">{formatMoney(m.refunded)}</TableCell>
                <TableCell className="text-right">{formatMoney(m.revenue)}</TableCell>
                <TableCell className="text-right">{formatMoney(m.gst)}</TableCell>
                <TableCell className="text-right">{number.format(m.newPaying)}</TableCell>
                <TableCell className="text-right">{number.format(m.churned)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      <section aria-labelledby="mix" className="flex flex-col gap-3">
        <h2 id="mix" className="font-heading text-lg font-semibold">
          Plan mix
        </h2>
        {r.plans.length === 0 ? (
          <EmptyState icon={IndianRupee}>No business is paying yet.</EmptyState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Plan</TableHead>
                <TableHead scope="col" className="text-right">
                  Paying
                </TableHead>
                <TableHead scope="col" className="text-right">
                  MRR
                </TableHead>
                <TableHead scope="col">Share of MRR</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.plans.map((plan) => {
                const share = r.mrr > 0 ? plan.mrr / r.mrr : 0;
                return (
                  <TableRow key={plan.key} className="tabular-nums">
                    <th scope="row" className="px-4 py-2.5 text-left font-medium">
                      {plan.name}
                    </th>
                    <TableCell className="text-right">{number.format(plan.paying)}</TableCell>
                    <TableCell className="text-right">{formatMoney(plan.mrr)}</TableCell>
                    <TableCell>
                      <span className="flex items-center gap-2">
                        <span aria-hidden className="h-2 w-32 rounded-full bg-muted">
                          <span
                            className="block h-2 rounded-full bg-primary"
                            style={{ width: `${Math.round(share * 100)}%` }}
                          />
                        </span>
                        {percent.format(share)}
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        <p className="text-sm text-muted-foreground">
          Monthly: {number.format(r.cycles.monthly.paying)} paying,{" "}
          {formatMoney(r.cycles.monthly.mrr)} MRR · Yearly: {number.format(r.cycles.yearly.paying)}{" "}
          paying, {formatMoney(r.cycles.yearly.mrr)} MRR
        </p>
      </section>

      <SectionCard title="How these are counted">
        <ul className="flex max-w-3xl list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
          <li>
            A business is paying while its plan is active, past due or in grace, at a price above 0.
            Trials, complimentary and custom-priced plans at 0 are not counted.
          </li>
          <li>
            MRR is what paying plans and their add-ons are charged a month, as priced when the plan
            was assigned or paid for. Yearly plans count a twelfth.
          </li>
          <li>
            Churn is the paying businesses whose plan ended in the last 30 days, out of those that
            paid at some point in them (paying now plus stopped).
          </li>
          <li>
            A failed payment is a renewal that failed at Razorpay, or didn&apos;t arrive 2 days
            after the period ended.
          </li>
          <li>
            Months are in India time. Revenue and GST come from the GST invoices less credit notes;
            collected and refunded are the money that moved. New paying is a business&apos;s first
            online payment.
          </li>
        </ul>
      </SectionCard>
    </div>
  );
}

export default function RevenuePage() {
  return (
    <PageContainer>
      <PageHeader title="Revenue" />
      <Suspense fallback={<TableSkeleton />}>
        <Revenue />
      </Suspense>
    </PageContainer>
  );
}
