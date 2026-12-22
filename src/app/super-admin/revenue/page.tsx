import type { Metadata } from "next";
import { Suspense } from "react";

import { formatMoney } from "@/modules/core";
import { getRevenue } from "@/modules/saas/server";

import { MonthlyBars, monthLabel } from "../_components/monthly-bars";
import { StatTile } from "../_components/stat-tile";
import { indiaDateTime, rupees } from "../_lib/format";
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
          <StatTile
            label="MRR"
            value={rupees.format(r.mrr)}
            detail="What paying plans are charged a month, add-ons included"
          />
          <StatTile label="ARR" value={rupees.format(r.arr)} detail="MRR × 12" />
          <StatTile
            label="Paying businesses"
            value={number.format(r.paying)}
            detail="Active, past due or in grace, at a price above 0"
          />
          <StatTile
            label="ARPU"
            value={r.arpu === null ? null : rupees.format(r.arpu)}
            detail="MRR per paying business"
          />
          <StatTile
            label="Churn (30 days)"
            value={r.churn.rate30d === null ? null : percent.format(r.churn.rate30d)}
            detail={`${number.format(r.churn.churned30d)} stopped paying · ${rupees.format(
              r.churn.lostMrr30d,
            )} MRR lost`}
          />
          <StatTile
            label="Failed payments (30 days)"
            value={number.format(r.failedPayments30d)}
            status={r.failedPayments30d > 0 ? "warning" : undefined}
            detail="Renewals that failed or didn't arrive"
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
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Month
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Payments
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Collected
                  <span className="block text-xs font-normal">GST included</span>
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Refunded
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Revenue
                  <span className="block text-xs font-normal">invoiced, less credit notes</span>
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  GST
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  New paying
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Stopped
                </th>
              </tr>
            </thead>
            <tbody>
              {newest.map((m) => (
                <tr key={m.month} className="border-t tabular-nums">
                  <th scope="row" className="px-4 py-2 text-left font-normal">
                    {monthLabel(m.month)}
                  </th>
                  <td className="px-4 py-2 text-right">{number.format(m.payments)}</td>
                  <td className="px-4 py-2 text-right">{formatMoney(m.collected)}</td>
                  <td className="px-4 py-2 text-right">{formatMoney(m.refunded)}</td>
                  <td className="px-4 py-2 text-right">{formatMoney(m.revenue)}</td>
                  <td className="px-4 py-2 text-right">{formatMoney(m.gst)}</td>
                  <td className="px-4 py-2 text-right">{number.format(m.newPaying)}</td>
                  <td className="px-4 py-2 text-right">{number.format(m.churned)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="mix" className="flex flex-col gap-3">
        <h2 id="mix" className="font-heading text-lg font-semibold">
          Plan mix
        </h2>
        {r.plans.length === 0 ? (
          <p className="text-sm text-muted-foreground">No business is paying yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Plan
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Paying
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    MRR
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Share of MRR
                  </th>
                </tr>
              </thead>
              <tbody>
                {r.plans.map((plan) => {
                  const share = r.mrr > 0 ? plan.mrr / r.mrr : 0;
                  return (
                    <tr key={plan.key} className="border-t tabular-nums">
                      <th scope="row" className="px-4 py-2 text-left font-medium">
                        {plan.name}
                      </th>
                      <td className="px-4 py-2 text-right">{number.format(plan.paying)}</td>
                      <td className="px-4 py-2 text-right">{formatMoney(plan.mrr)}</td>
                      <td className="px-4 py-2">
                        <span className="flex items-center gap-2">
                          <span aria-hidden className="h-2 w-32 rounded-full bg-muted">
                            <span
                              className="block h-2 rounded-full bg-primary"
                              style={{ width: `${Math.round(share * 100)}%` }}
                            />
                          </span>
                          {percent.format(share)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-sm text-muted-foreground">
          Monthly: {number.format(r.cycles.monthly.paying)} paying,{" "}
          {formatMoney(r.cycles.monthly.mrr)} MRR · Yearly: {number.format(r.cycles.yearly.paying)}{" "}
          paying, {formatMoney(r.cycles.yearly.mrr)} MRR
        </p>
      </section>

      <section
        aria-labelledby="terms"
        className="flex flex-col gap-2 text-sm text-muted-foreground"
      >
        <h2 id="terms" className="font-heading text-base font-semibold text-foreground">
          How these are counted
        </h2>
        <ul className="flex list-disc flex-col gap-1 pl-5">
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
      </section>
    </div>
  );
}

export default function RevenuePage() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-10">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Revenue</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Revenue />
      </Suspense>
    </div>
  );
}
