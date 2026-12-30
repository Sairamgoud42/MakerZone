/** What staff earned (Task 11.3): totals, each person, and the lines behind it. */
import Link from "next/link";

import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { formatMoney } from "@/modules/core";
import {
  COMMISSION_LINES_SHOWN,
  describeCommissionRate,
  type CommissionReport,
} from "@/modules/salon";

import { moneyFigure } from "../dashboard/figures";
import { countLabel, dayLabel, quantityLabel } from "../reports/format";
import { ReportTable } from "../reports/report-table";

export function CommissionView({
  report,
  currency,
  staffHref,
  linkInvoices,
}: {
  report: CommissionReport;
  currency: string;
  /** The same report for one person. */
  staffHref: (staffId: string) => string;
  linkInvoices: boolean;
}) {
  const money = (n: number) => formatMoney(n, currency);
  const { totals, rows, lines } = report;
  const withYear = report.from.slice(0, 4) !== report.to.slice(0, 4);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Commission"
          value={moneyFigure(totals.amount, currency)}
          fullValue={money(totals.amount)}
          note="Earned less taken back"
        />
        <StatCard
          label="Earned"
          value={moneyFigure(totals.earned, currency)}
          fullValue={money(totals.earned)}
          note="On bills paid in this period"
        />
        <StatCard
          label="Taken back"
          value={moneyFigure(totals.reversed, currency)}
          fullValue={money(totals.reversed)}
          note="Payments reversed, bills cancelled"
        />
      </div>

      <ReportTable
        id="commission-staff"
        title="Staff"
        note="By the day a bill was paid in full. Sales are after discounts, before GST."
        columns={[
          { label: "Staff" },
          { label: "Items", numeric: true },
          { label: "Sales", numeric: true },
          { label: "Earned", numeric: true },
          { label: "Taken back", numeric: true },
          { label: "Commission", numeric: true },
        ]}
        rows={rows.map((r) => ({
          key: r.staffId,
          cells: [
            <Link key="name" href={staffHref(r.staffId)} className="hover:underline">
              {r.isActive ? r.name : `${r.name} (inactive)`}
            </Link>,
            countLabel(r.items),
            money(r.base),
            money(r.earned),
            money(r.reversed),
            money(r.amount),
          ],
        }))}
        total={
          rows.length > 1
            ? [
                "Total",
                countLabel(totals.items),
                money(totals.base),
                money(totals.earned),
                money(totals.reversed),
                money(totals.amount),
              ]
            : undefined
        }
        empty="No commission in this period."
      />

      {lines.length > 0 && (
        <ReportTable
          id="commission-lines"
          title="What it is for"
          note={
            lines.length >= COMMISSION_LINES_SHOWN
              ? `The newest ${COMMISSION_LINES_SHOWN}. Choose one person or a shorter period to see the rest.`
              : undefined
          }
          columns={[
            { label: "Item" },
            { label: "Staff" },
            { label: "Date" },
            { label: "Invoice" },
            { label: "Sales", numeric: true },
            { label: "Rate", numeric: true },
            { label: "Commission", numeric: true },
          ]}
          rows={lines.map((l) => ({
            key: l.id,
            cells: [
              <>
                {l.qty === 1 ? l.description : `${quantityLabel(l.qty)} × ${l.description}`}
                {l.entry === "reversed" && (
                  <StatusBadge tone="neutral" className="ml-2">
                    taken back
                  </StatusBadge>
                )}
              </>,
              l.name,
              dayLabel(l.date, withYear),
              linkInvoices ? (
                <Link key="invoice" href={`/invoices/${l.invoiceId}`} className="hover:underline">
                  {l.invoiceNumber}
                </Link>
              ) : (
                l.invoiceNumber
              ),
              money(l.base),
              describeCommissionRate(l, money),
              money(l.amount),
            ],
          }))}
          empty=""
        />
      )}
    </div>
  );
}
