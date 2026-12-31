import { Download, FileSpreadsheet, FileText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { FilterTabs } from "@/components/shared/filter-tabs";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { getBusinessCurrency } from "@/modules/core/server";
import {
  REPORT_INTERVALS,
  REPORT_KEYS,
  REPORT_LABELS,
  REPORT_PRESETS,
  REPORT_PRESET_LABELS,
  daysBetween,
  defaultInterval,
  presetOf,
  presetRange,
  reportHasInterval,
  reportQuerySchema,
  todayIn,
  type ReportExportFormat,
  type ReportInterval,
  type ReportKey,
  type ReportQuery,
} from "@/modules/reporting";
import { getReport } from "@/modules/reporting/server";
import { listBranches, type RequestContext } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import {
  AppointmentsView,
  CustomersView,
  SalesView,
  ServicesView,
  StaffView,
} from "./report-views";

export const metadata: Metadata = { title: "Reports" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

const dayRange = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** Where Reports & Analytics can be had, for those who look after the plan. */
function ReportsOffer({ ctx }: { ctx: RequestContext }) {
  if (!ctx.permissions.has("business_admin.subscription.view")) {
    return (
      <Notice>Reports come with Reports &amp; Analytics, which is not on for this business.</Notice>
    );
  }
  const entitled = Boolean(ctx.entitlements.reporting);
  return (
    <Notice>
      Sales, appointment, staff, service and customer reports come with Reports &amp; Analytics.{" "}
      <Link
        href={entitled ? "/settings/modules" : "/settings/subscription"}
        className="text-link underline-offset-4 hover:underline"
      >
        {entitled ? "Turn it on" : "See plans"}
      </Link>
    </Notice>
  );
}

async function ReportBody({
  ctx,
  report,
  query,
  currency,
}: {
  ctx: RequestContext;
  report: ReportKey;
  query: ReportQuery;
  currency: string;
}) {
  const { client } = ctx;
  const tenantId = ctx.tenant.id;
  switch (report) {
    case "sales":
      return (
        <SalesView report={await getReport(client, tenantId, report, query)} currency={currency} />
      );
    case "appointments":
      return <AppointmentsView report={await getReport(client, tenantId, report, query)} />;
    case "staff":
      return (
        <StaffView report={await getReport(client, tenantId, report, query)} currency={currency} />
      );
    case "services":
      return (
        <ServicesView
          report={await getReport(client, tenantId, report, query)}
          currency={currency}
        />
      );
    case "customers":
      return (
        <CustomersView
          report={await getReport(client, tenantId, report, query)}
          currency={currency}
        />
      );
  }
}

/** FR-RPT-02 – FR-RPT-06 (Task 8.3): one report at a time, for dates and a branch. */
async function ReportsLoader({
  searchParams,
}: {
  searchParams: PageProps<"/reports">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/reports");
  const can = (permission: string) => ctx.permissions.has(permission);
  if (!ctx.enabledModules.has("reporting")) return <ReportsOffer ctx={ctx} />;
  if (!can("reporting.report.view")) {
    return <Notice>You don&apos;t have access to reports.</Notice>;
  }

  const available = REPORT_KEYS.filter(
    (k) =>
      (k !== "appointments" || ctx.enabledModules.has("appointments")) &&
      (k !== "customers" || can("core.customer.view")),
  );
  const { allBranches, branchIds } = ctx.membership;
  const [params, zone, currency, branches] = await Promise.all([
    searchParams,
    getBusinessTimeZone(ctx.client, ctx.tenant.id).catch(() => "Asia/Kolkata"),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
    listBranches(ctx.client, ctx.tenant.id, { includeInactive: true }),
  ]);
  const report = available.find((k) => k === one(params.report)) ?? available[0];
  const mine = branches.filter((b) => allBranches || branchIds.includes(b.id));
  const branch = mine.find((b) => b.id === one(params.branch));
  const today = todayIn(zone);
  const from = one(params.from) || presetRange("month", today).from;
  const to = one(params.to) || today;
  const askedInterval = REPORT_INTERVALS.find((i) => i === one(params.interval));
  const parsed = reportQuerySchema.safeParse({
    from,
    to,
    branchId: branch?.id,
    interval: askedInterval ?? defaultInterval(daysBetween(from, to)),
  });
  const interval: ReportInterval = parsed.success ? parsed.data.interval : "day";
  const preset = presetOf(from, to, today);

  const href = (changes: Record<string, string | undefined>) => {
    const values: Record<string, string | undefined> = {
      report,
      from,
      to,
      branch: branch?.id,
      interval: askedInterval,
      ...changes,
    };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(values)) if (value) query.set(key, value);
    return `/reports?${query}`;
  };
  const download = (format: ReportExportFormat) => {
    const query = new URLSearchParams({ format, from, to, interval });
    if (branch) query.set("branchId", branch.id);
    return `/api/v1/reports/${report}/export?${query}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Reports" className="flex flex-wrap gap-1 border-b text-sm">
        {available.map((k) => (
          <Link
            key={k}
            href={href({ report: k })}
            aria-current={k === report ? "page" : undefined}
            className="-mb-px border-b-2 border-transparent px-3 py-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=page]:border-primary aria-[current=page]:font-medium aria-[current=page]:text-foreground"
          >
            {REPORT_LABELS[k]}
          </Link>
        ))}
      </nav>

      {/* One row of filters above everything they apply to. */}
      <div className="flex flex-col gap-3">
        <FilterTabs
          label="Period"
          items={REPORT_PRESETS.map((p) => ({
            href: href({ ...presetRange(p, today), interval: undefined }),
            label: REPORT_PRESET_LABELS[p],
            current: p === preset,
          }))}
        />
        <form action="/reports" className="flex flex-wrap items-end gap-3 text-sm">
          <input type="hidden" name="report" value={report} />
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">From</span>
            <Input type="date" name="from" defaultValue={from} required className="w-auto" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">To</span>
            <Input type="date" name="to" defaultValue={to} required className="w-auto" />
          </label>
          {mine.length > 1 && (
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">Branch</span>
              <NativeSelect name="branch" defaultValue={branch?.id ?? ""}>
                <NativeSelectOption value="">
                  {allBranches ? "All branches" : "All my branches"}
                </NativeSelectOption>
                {mine.map((b) => (
                  <NativeSelectOption key={b.id} value={b.id}>
                    {b.name}
                    {b.isActive ? "" : " (closed)"}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
          )}
          {reportHasInterval(report) && (
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">Show</span>
              <NativeSelect name="interval" defaultValue={interval}>
                <NativeSelectOption value="day">Each day</NativeSelectOption>
                <NativeSelectOption value="month">Each month</NativeSelectOption>
              </NativeSelect>
            </label>
          )}
          <Button type="submit" variant="outline">
            Show
          </Button>
        </form>
      </div>

      {!parsed.success ? (
        <Notice>{parsed.error.issues[0]?.message ?? "Check the dates."}</Notice>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {from === to
                ? dayRange.format(asDate(from))
                : dayRange.formatRange(asDate(from), asDate(to))}
              {branch
                ? ` at ${branch.name}`
                : mine.length > 1
                  ? `, ${allBranches ? "all branches" : "all your branches"}`
                  : ""}
            </p>
            {can("reporting.report.export") && (
              <div className="ml-auto flex items-center gap-2 text-sm">
                <span className="text-muted-foreground">Download</span>
                <Button asChild size="sm" variant="outline">
                  <a href={download("xlsx")} download>
                    <FileSpreadsheet aria-hidden />
                    Excel
                  </a>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <a href={download("csv")} download>
                    <Download aria-hidden />
                    CSV
                  </a>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <a href={download("pdf")} download>
                    <FileText aria-hidden />
                    PDF
                  </a>
                </Button>
              </div>
            )}
          </div>
          <ReportBody ctx={ctx} report={report} query={parsed.data} currency={currency} />
        </>
      )}
    </div>
  );
}

export default function ReportsPage({ searchParams }: PageProps<"/reports">) {
  return (
    <PageContainer>
      <PageHeader title="Reports" />
      <Suspense fallback={<CardSkeleton />}>
        <ReportsLoader searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}
