import { Download, FileSpreadsheet } from "lucide-react";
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
  REPORT_PRESETS,
  REPORT_PRESET_LABELS,
  presetOf,
  presetRange,
  todayIn,
} from "@/modules/reporting";
import { COMMISSION_LINES_SHOWN, commissionQuerySchema } from "@/modules/salon";
import { getCommissionReport, listCommissionRules } from "@/modules/salon/server";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { seesEveryone } from "./access";
import { CommissionView } from "./commission-view";

export const metadata: Metadata = { title: "Commissions" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

const LINK = "text-primary underline-offset-4 hover:underline";

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
      {children}
    </p>
  );
}

async function CommissionActions() {
  const ctx = await requireWorkspacePage("/commissions");
  if (
    !ctx.enabledModules.has("salon") ||
    !ctx.permissions.has("salon.commission.view") ||
    !seesEveryone(ctx)
  ) {
    return null;
  }
  return (
    <Button asChild size="sm" variant="outline">
      <Link href="/commissions/rules">Commission rules</Link>
    </Button>
  );
}

/** What each person earned, for dates, a branch and a person (Task 11.3). */
async function Commissions({
  searchParams,
}: {
  searchParams: PageProps<"/commissions">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/commissions");
  const can = (permission: string) => ctx.permissions.has(permission);
  if (!ctx.enabledModules.has("salon") || !can("salon.commission.view")) {
    return (
      <Notice>
        You don&apos;t have access to commissions. They come with the Salon Management module.
      </Notice>
    );
  }
  const everyone = seesEveryone(ctx);
  const [params, zone, currency, branches, rules] = await Promise.all([
    searchParams,
    getBusinessTimeZone(ctx.client, ctx.tenant.id).catch(() => "Asia/Kolkata"),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
    listBranches(ctx.client, ctx.tenant.id, { includeInactive: true }),
    everyone ? listCommissionRules(ctx.client, ctx.tenant.id) : null,
  ]);
  const { allBranches, branchIds } = ctx.membership;
  const mine = branches.filter((b) => allBranches || branchIds.includes(b.id));
  const branch = mine.find((b) => b.id === one(params.branch));
  const today = todayIn(zone);
  const from = one(params.from) || presetRange("month", today).from;
  const to = one(params.to) || today;
  const preset = presetOf(from, to, today);
  const parsed = commissionQuerySchema.safeParse({
    from,
    to,
    branchId: branch?.id,
    staffId: one(params.staff),
  });
  const staffId = parsed.success ? parsed.data.staffId : undefined;
  const report = parsed.success
    ? await getCommissionReport(ctx.client, ctx.tenant.id, parsed.data, {
        lines: COMMISSION_LINES_SHOWN,
      })
    : null;

  const href = (changes: Record<string, string | undefined>) => {
    const query = new URLSearchParams();
    const values = { from, to, branch: branch?.id, staff: staffId, ...changes };
    for (const [key, value] of Object.entries(values)) if (value) query.set(key, value);
    return `/commissions?${query}`;
  };
  const download = (format: "xlsx" | "csv") => {
    const query = new URLSearchParams({ format, from, to });
    if (branch) query.set("branchId", branch.id);
    if (staffId) query.set("staffId", staffId);
    return `/api/v1/commissions/export?${query}`;
  };

  return (
    <div className="flex flex-col gap-6">
      {rules?.length === 0 && (
        <p className="rounded-xl border bg-card p-4 text-sm">
          No one earns commission yet.{" "}
          {can("salon.commission.manage") && (
            <Link href="/commissions/rules" className={LINK}>
              Add the first rule
            </Link>
          )}
        </p>
      )}
      <div className="flex flex-col gap-3">
        <FilterTabs
          label="Period"
          items={REPORT_PRESETS.map((p) => ({
            href: href(presetRange(p, today)),
            label: REPORT_PRESET_LABELS[p],
            current: p === preset,
          }))}
        />
        <form action="/commissions" className="flex flex-wrap items-end gap-3 text-sm">
          {staffId && <input type="hidden" name="staff" value={staffId} />}
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">From</span>
            <Input type="date" name="from" defaultValue={from} required className="w-auto" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">To</span>
            <Input type="date" name="to" defaultValue={to} required className="w-auto" />
          </label>
          {everyone && mine.length > 1 && (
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
          <Button type="submit" variant="outline">
            Show
          </Button>
        </form>
      </div>

      {!parsed.success || !report ? (
        <Notice>
          {parsed.success ? "" : (parsed.error.issues[0]?.message ?? "Check the dates.")}
        </Notice>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm empty:hidden">
            {staffId && everyone && (
              <p>
                Only {report.rows[0]?.name ?? "one person"}.{" "}
                <Link href={href({ staff: undefined })} className={LINK}>
                  Show everyone
                </Link>
              </p>
            )}
            {can("salon.commission.export") && (
              <div className="ml-auto flex items-center gap-2">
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
              </div>
            )}
          </div>
          <CommissionView
            report={report}
            currency={currency}
            staffHref={(id) => href({ staff: id })}
            linkInvoices={can("core.invoice.view")}
          />
        </>
      )}
    </div>
  );
}

export default function CommissionsPage({ searchParams }: PageProps<"/commissions">) {
  return (
    <PageContainer>
      <PageHeader
        title="Commissions"
        actions={
          <Suspense>
            <CommissionActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Commissions searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}
