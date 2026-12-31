/**
 * What each report shows (Task 8.3): a few totals as tiles, then the tables
 * that download as Excel, CSV or PDF. Server components; the figures come from
 * getReport().
 */
import Link from "next/link";

import { StatCard } from "@/components/shared/stat-card";
import { PAYMENT_METHOD_LABELS, formatMoney, type PaymentMethod } from "@/modules/core";
import { formatPhone } from "@/modules/customers";
import {
  busyShare,
  type AppointmentCounts,
  type AppointmentsReport,
  type CustomersReport,
  type SalesReport,
  type ServicesReport,
  type StaffReport,
} from "@/modules/reporting";

import { DailyChart } from "../dashboard/daily-chart";
import { moneyFigure } from "../dashboard/figures";
import { countLabel, dayLabel, hoursLabel, periodLabel, quantityLabel, shareLabel } from "./format";
import { ReportTable, type ReportColumn } from "./report-table";

const plural = (n: number, word: string) => `${countLabel(n)} ${word}${n === 1 ? "" : "s"}`;
const spansYears = (r: { from: string; to: string }) => r.from.slice(0, 4) !== r.to.slice(0, 4);

function Tiles({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{children}</div>;
}

function MoneyTile({
  label,
  amount,
  currency,
  note,
}: {
  label: string;
  amount: number;
  currency: string;
  note?: string;
}) {
  return (
    <StatCard
      label={label}
      value={moneyFigure(amount, currency)}
      fullValue={formatMoney(amount, currency)}
      note={note}
    />
  );
}

export function SalesView({ report, currency }: { report: SalesReport; currency: string }) {
  const money = (amount: number) => formatMoney(amount, currency);
  const { totals } = report;
  const byMonth = report.interval === "month";
  const withYear = spansYears(report);

  return (
    <div className="flex flex-col gap-6">
      <Tiles>
        <MoneyTile
          label="Invoiced"
          amount={totals.invoiced}
          currency={currency}
          note={plural(totals.invoices, "invoice")}
        />
        <MoneyTile
          label="Collected"
          amount={totals.collected}
          currency={currency}
          note="Payments received"
        />
        <MoneyTile
          label="Still due"
          amount={totals.due}
          currency={currency}
          note="On this period's invoices"
        />
        <MoneyTile
          label="Discounts"
          amount={totals.discount}
          currency={currency}
          note={`Tax ${money(totals.tax)}`}
        />
      </Tiles>
      {totals.cancelled > 0 && (
        <p className="text-sm text-muted-foreground">
          {plural(totals.cancelled, "invoice")} from this period cancelled since (
          {money(totals.cancelledAmount)}), not counted.
        </p>
      )}

      {!byMonth && report.periods.length > 1 && (
        <DailyChart
          days={report.periods.map((p) => ({
            date: p.period,
            invoiced: p.invoiced,
            collected: p.collected,
          }))}
          currency={currency}
        />
      )}

      <ReportTable
        id="sales-periods"
        title={byMonth ? "By month" : "By day"}
        columns={[
          { label: byMonth ? "Month" : "Day" },
          { label: "Invoices", numeric: true },
          { label: "Invoiced", numeric: true },
          { label: "Discounts", numeric: true },
          { label: "Tax", numeric: true },
          { label: "Collected", numeric: true },
        ]}
        rows={report.periods.map((p) => ({
          key: p.period,
          cells: [
            periodLabel(p.period, report.interval, withYear),
            countLabel(p.invoices),
            money(p.invoiced),
            money(p.discount),
            money(p.tax),
            money(p.collected),
          ],
        }))}
        total={[
          "Total",
          countLabel(totals.invoices),
          money(totals.invoiced),
          money(totals.discount),
          money(totals.tax),
          money(totals.collected),
        ]}
        empty="No days in this period."
      />

      <ReportTable
        id="sales-methods"
        title="Payment methods"
        columns={[
          { label: "Method" },
          { label: "Payments", numeric: true },
          { label: "Amount", numeric: true },
        ]}
        rows={report.methods.map((m) => ({
          key: m.method,
          cells: [
            PAYMENT_METHOD_LABELS[m.method as PaymentMethod] ?? m.method,
            countLabel(m.payments),
            money(m.amount),
          ],
        }))}
        empty="No payments received in this period."
      />

      {report.branches.length > 1 && (
        <ReportTable
          id="sales-branches"
          title="Branches"
          columns={[
            { label: "Branch" },
            { label: "Invoices", numeric: true },
            { label: "Invoiced", numeric: true },
            { label: "Collected", numeric: true },
            { label: "Still due", numeric: true },
          ]}
          rows={report.branches.map((b) => ({
            key: b.branchId,
            cells: [
              b.name,
              countLabel(b.invoices),
              money(b.invoiced),
              money(b.collected),
              money(b.due),
            ],
          }))}
          empty="No branches."
        />
      )}
    </div>
  );
}

const COUNT_COLUMNS: ReportColumn[] = [
  { label: "Booked", numeric: true },
  { label: "Completed", numeric: true },
  { label: "Cancelled", numeric: true },
  { label: "No-shows", numeric: true },
  { label: "Online", numeric: true },
];
const countCells = (c: AppointmentCounts) =>
  [c.booked, c.completed, c.cancelled, c.noShows, c.online].map(countLabel);

export function AppointmentsView({ report }: { report: AppointmentsReport }) {
  const { totals } = report;
  const byMonth = report.interval === "month";
  const withYear = spansYears(report);

  return (
    <div className="flex flex-col gap-6">
      <Tiles>
        <StatCard
          label="Booked"
          value={countLabel(totals.booked)}
          note={`${countLabel(totals.online)} online`}
        />
        <StatCard label="Completed" value={countLabel(totals.completed)} />
        <StatCard label="No-shows" value={countLabel(totals.noShows)} />
        <StatCard label="Cancelled" value={countLabel(totals.cancelled)} />
      </Tiles>

      <ReportTable
        id="appointments-periods"
        title={byMonth ? "By month" : "By day"}
        note="By the day they start. Booked counts all but the cancelled."
        columns={[{ label: byMonth ? "Month" : "Day" }, ...COUNT_COLUMNS]}
        rows={report.periods.map((p) => ({
          key: p.period,
          cells: [periodLabel(p.period, report.interval, withYear), ...countCells(p)],
        }))}
        total={["Total", ...countCells(totals)]}
        empty="No days in this period."
      />

      {report.branches.length > 1 && (
        <ReportTable
          id="appointments-branches"
          title="Branches"
          columns={[{ label: "Branch" }, ...COUNT_COLUMNS]}
          rows={report.branches.map((b) => ({
            key: b.branchId,
            cells: [b.name, ...countCells(b)],
          }))}
          empty="No branches."
        />
      )}
    </div>
  );
}

export function StaffView({ report, currency }: { report: StaffReport; currency: string }) {
  return (
    <ReportTable
      id="staff"
      title="Staff"
      note="Billed: invoice lines they did. Busy: booked time over working hours (less breaks, leave and holidays)."
      columns={[
        { label: "Staff" },
        { label: "Appointments", numeric: true },
        { label: "Services done", numeric: true },
        { label: "No-shows", numeric: true },
        { label: "Billed", numeric: true },
        { label: "Booked", numeric: true },
        { label: "Working", numeric: true },
        { label: "Busy", numeric: true },
      ]}
      rows={report.rows.map((s) => ({
        key: s.staffId,
        cells: [
          s.isActive ? s.name : `${s.name} (inactive)`,
          countLabel(s.appointments),
          countLabel(s.services),
          countLabel(s.noShows),
          formatMoney(s.billed, currency),
          hoursLabel(s.bookedMinutes),
          hoursLabel(s.workingMinutes),
          shareLabel(busyShare(s.bookedMinutes, s.workingMinutes)),
        ],
      }))}
      empty="No one worked, was booked or billed in this period."
    />
  );
}

export function ServicesView({ report, currency }: { report: ServicesReport; currency: string }) {
  return (
    <ReportTable
      id="services"
      title="Services"
      note="Booked and done: in appointments. Sold and billed: on invoices."
      columns={[
        { label: "Service" },
        { label: "Booked", numeric: true },
        { label: "Done", numeric: true },
        { label: "Sold", numeric: true },
        { label: "Billed", numeric: true },
      ]}
      rows={report.rows.map((s) => ({
        key: s.serviceId ?? s.name ?? "other",
        cells: [
          s.name ?? <span className="text-muted-foreground">Other items</span>,
          countLabel(s.booked),
          countLabel(s.done),
          quantityLabel(s.sold),
          formatMoney(s.billed, currency),
        ],
      }))}
      empty="No services booked or sold in this period."
    />
  );
}

export function CustomersView({ report, currency }: { report: CustomersReport; currency: string }) {
  const { summary } = report;
  const withYear = spansYears(report);
  return (
    <div className="flex flex-col gap-6">
      <Tiles>
        <StatCard
          label="Customers seen"
          value={countLabel(summary.visiting)}
          note="With a visit or an invoice"
        />
        <StatCard label="New" value={countLabel(summary.new)} note="Their first time" />
        <StatCard label="Returning" value={countLabel(summary.returning)} note="Been before" />
        <StatCard
          label="Added"
          value={countLabel(summary.added)}
          note="To the customer list, every branch"
        />
      </Tiles>

      <ReportTable
        id="customers-top"
        title="Top customers"
        note="By spend, then visits. Here the first 20; the download lists everyone seen."
        columns={[
          { label: "Customer" },
          { label: "Phone" },
          { label: "Visits", numeric: true },
          { label: "Invoices", numeric: true },
          { label: "Spent", numeric: true },
          { label: "Last seen" },
        ]}
        rows={report.top.map((c) => ({
          key: c.customerId,
          cells: [
            <Link key="name" href={`/customers/${c.customerId}`} className="hover:underline">
              {c.name}
            </Link>,
            formatPhone(c.phone),
            countLabel(c.visits),
            countLabel(c.invoices),
            formatMoney(c.spent, currency),
            dayLabel(c.lastAt, withYear),
          ],
        }))}
        empty="No customers visited or were billed in this period."
      />
    </div>
  );
}
