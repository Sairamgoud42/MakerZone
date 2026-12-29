import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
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

const FIELD =
  "h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const LINK = "text-primary underline-offset-4 hover:underline";

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-lg border p-6 text-sm text-muted-foreground">
      {children}
    </p>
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
        <p className="rounded-lg border p-4 text-sm">
          No one earns commission yet.{" "}
          {can("salon.commission.manage") && (
            <Link href="/commissions/rules" className={LINK}>
              Add the first rule
            </Link>
          )}
        </p>
      )}
      <div className="flex flex-col gap-3">
        <nav aria-label="Period" className="flex flex-wrap gap-2 text-sm">
          {REPORT_PRESETS.map((p) => (
            <Link
              key={p}
              href={href(presetRange(p, today))}
              aria-current={p === preset ? "page" : undefined}
              className="rounded-full border px-3 py-1 aria-[current=page]:bg-muted aria-[current=page]:font-medium"
            >
              {REPORT_PRESET_LABELS[p]}
            </Link>
          ))}
        </nav>
        <form action="/commissions" className="flex flex-wrap items-end gap-3 text-sm">
          {staffId && <input type="hidden" name="staff" value={staffId} />}
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">From</span>
            <input type="date" name="from" defaultValue={from} required className={FIELD} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">To</span>
            <input type="date" name="to" defaultValue={to} required className={FIELD} />
          </label>
          {everyone && mine.length > 1 && (
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">Branch</span>
              <select name="branch" defaultValue={branch?.id ?? ""} className={FIELD}>
                <option value="">{allBranches ? "All branches" : "All my branches"}</option>
                {mine.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                    {b.isActive ? "" : " (closed)"}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Button type="submit" size="sm" variant="outline">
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
              <p className="ml-auto flex items-center gap-3">
                <span className="text-muted-foreground">Download</span>
                <a href={download("xlsx")} download className={LINK}>
                  Excel
                </a>
                <a href={download("csv")} download className={LINK}>
                  CSV
                </a>
              </p>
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
      {everyone && (
        <p className="text-sm">
          <Link href="/commissions/rules" className={LINK}>
            Commission rules
          </Link>
        </p>
      )}
    </div>
  );
}

export default function CommissionsPage({ searchParams }: PageProps<"/commissions">) {
  return (
    <div className="flex flex-col gap-4 px-4 py-6 sm:px-6">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Commissions</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Commissions searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
