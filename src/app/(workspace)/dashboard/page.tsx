import type { Metadata } from "next";
import { AlertTriangle, Circle, CircleCheck, Clock } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { formatMoney } from "@/modules/core";
import { getBusinessCurrency } from "@/modules/core/server";
import { moduleRegistry, isModuleKey } from "@/modules/registry";
import {
  DASHBOARD_PERIODS,
  DASHBOARD_PERIOD_LABELS,
  comparedWith,
  daysBetween,
  isDashboardPeriod,
  periodRange,
  todayIn,
  type DashboardPeriod,
} from "@/modules/reporting";
import { getDashboardSummary } from "@/modules/reporting/server";
import { effectiveSubscriptionStatus, limitFor, onboardingChecklist } from "@/modules/tenants";
import { getOnboardingProgress, listBranches, type RequestContext } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { DailyChart } from "./daily-chart";
import { Delta, StatTile, moneyFigure } from "./figures";

export const metadata: Metadata = { title: "Dashboard" };

type SearchParams = Awaited<PageProps<"/dashboard">["searchParams"]>;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });
const dayRange = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

const SELECT =
  "h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const DAY = 24 * 60 * 60 * 1000;

/** Whole days left until a date (0 once it has passed). Rendered per request. */
function daysUntil(iso: string): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / DAY));
}

function SubscriptionCard({ ctx }: { ctx: RequestContext }) {
  const sub = ctx.subscription;
  const status = effectiveSubscriptionStatus(sub);
  if (!sub || !status) {
    return <p className="text-sm text-muted-foreground">No subscription.</p>;
  }
  const plan = sub.planKey.charAt(0).toUpperCase() + sub.planKey.slice(1);

  if (status === "trialing" && sub.trialEndsAt) {
    const days = daysUntil(sub.trialEndsAt);
    return (
      <p className="flex items-center gap-2 text-sm">
        <Clock aria-hidden className="size-4 text-muted-foreground" />
        {plan} trial: {days} day{days === 1 ? "" : "s"} left (until{" "}
        {date.format(new Date(sub.trialEndsAt))}).
      </p>
    );
  }
  if (status === "active") {
    return (
      <p className="flex items-center gap-2 text-sm">
        <CircleCheck aria-hidden className="size-4 text-emerald-600 dark:text-emerald-400" />
        {plan} plan, renews {date.format(new Date(sub.currentPeriodEnd))}.
      </p>
    );
  }
  return (
    <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
      <AlertTriangle aria-hidden className="size-4" />
      {plan} plan: {status.replace("_", " ")}.{" "}
      {status === "read_only"
        ? "You can look things up, but not make changes until it is renewed."
        : "Renew it to keep using MakerZone."}
    </p>
  );
}

function UsageTile({ ctx, metric, label }: { ctx: RequestContext; metric: string; label: string }) {
  const used = ctx.usage[metric] ?? 0;
  const { hard } = limitFor(ctx, metric);
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-card p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="font-heading text-2xl font-semibold tabular-nums">
        {used}
        {hard !== null && <span className="text-base text-muted-foreground"> of {hard}</span>}
      </span>
    </div>
  );
}

/** "Finish setting up" (§8.A progress tracking) until every step is done or skipped. */
async function SetupChecklist({ ctx }: { ctx: RequestContext }) {
  if (ctx.tenant.status !== "active" || !ctx.permissions.has("business_admin.settings.update")) {
    return null;
  }
  const progress = await getOnboardingProgress(ctx.client, ctx.tenant.id);
  if (progress.completedAt) return null;
  const items = onboardingChecklist(progress);
  const remaining = items.filter((item) => item.status === "todo");
  if (remaining.length === 0) return null;

  return (
    <section
      aria-labelledby="setup"
      className="flex flex-col gap-3 rounded-lg border border-primary/40 bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="setup" className="font-heading text-lg font-semibold">
          Finish setting up
        </h2>
        <span className="text-sm text-muted-foreground">
          {items.length - remaining.length} of {items.length} done
        </span>
      </div>
      <ul className="flex flex-col gap-1 text-sm">
        {remaining.map((item) => (
          <li key={item.key} className="flex items-center gap-2">
            <Circle aria-hidden className="size-4 text-muted-foreground" />
            {item.href ? (
              <Link href={item.href} className="underline-offset-4 hover:underline">
                {item.title}
              </Link>
            ) : (
              item.title
            )}
          </li>
        ))}
      </ul>
      <div>
        <Button asChild size="sm">
          <Link href="/setup">Continue setup</Link>
        </Button>
      </div>
    </section>
  );
}

/** Where the plan's Reports & Analytics can be had, for those who look after the plan. */
function FiguresOffer({ ctx }: { ctx: RequestContext }) {
  if (!ctx.permissions.has("business_admin.subscription.view")) return null;
  const entitled = Boolean(ctx.entitlements.reporting);
  return (
    <p className="text-sm text-muted-foreground">
      Sales, appointments and new customers at a glance come with Reports &amp; Analytics.{" "}
      {entitled ? (
        <Link href="/settings/modules" className="text-primary underline-offset-4 hover:underline">
          Turn it on
        </Link>
      ) : (
        <Link
          href="/settings/subscription"
          className="text-primary underline-offset-4 hover:underline"
        >
          See plans
        </Link>
      )}
    </p>
  );
}

/** FR-RPT-01: the period's figures, with the Reports & Analytics module and reporting.report.view. */
async function Figures({ ctx, params }: { ctx: RequestContext; params: SearchParams }) {
  if (!ctx.enabledModules.has("reporting")) return <FiguresOffer ctx={ctx} />;
  if (!ctx.permissions.has("reporting.report.view")) return null;

  const asked = one(params.period);
  const period: DashboardPeriod = isDashboardPeriod(asked) ? asked : "today";
  const { allBranches, branchIds } = ctx.membership;
  const [zone, currency, branches] = await Promise.all([
    getBusinessTimeZone(ctx.client, ctx.tenant.id).catch(() => "Asia/Kolkata"),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
    listBranches(ctx.client, ctx.tenant.id, { includeInactive: true }),
  ]);
  const mine = branches.filter((b) => allBranches || branchIds.includes(b.id));
  const branch = mine.find((b) => b.id === one(params.branch));
  const { from, to } = periodRange(period, todayIn(zone));
  const summary = await getDashboardSummary(ctx.client, ctx.tenant.id, {
    from,
    to,
    branchId: branch?.id,
  });
  const { sales, customers } = summary;
  const appointments = ctx.enabledModules.has("appointments") ? summary.appointments : null;
  const days = daysBetween(from, to);
  const before = comparedWith(days);
  const money = (amount: number) => ({
    value: moneyFigure(amount, currency),
    fullValue: formatMoney(amount, currency),
  });
  const href = (p: DashboardPeriod) => {
    const query = new URLSearchParams({ period: p });
    if (branch) query.set("branch", branch.id);
    return `/dashboard?${query}`;
  };

  return (
    <section aria-labelledby="figures" className="flex flex-col gap-3">
      <h2 id="figures" className="font-heading text-lg font-semibold">
        How it&apos;s going
      </h2>

      {/* One row of filters above everything they apply to. */}
      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label="Period" className="flex flex-wrap gap-2 text-sm">
          {DASHBOARD_PERIODS.map((p) => (
            <Link
              key={p}
              href={href(p)}
              aria-current={p === period ? "page" : undefined}
              className="rounded-full border px-3 py-1 aria-[current=page]:bg-muted aria-[current=page]:font-medium"
            >
              {DASHBOARD_PERIOD_LABELS[p]}
            </Link>
          ))}
        </nav>
        {mine.length > 1 && (
          <form action="/dashboard" className="flex items-center gap-2 text-sm">
            <input type="hidden" name="period" value={period} />
            <select
              name="branch"
              defaultValue={branch?.id ?? ""}
              aria-label="Branch"
              className={SELECT}
            >
              <option value="">{allBranches ? "All branches" : "All my branches"}</option>
              {mine.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.isActive ? "" : " (closed)"}
                </option>
              ))}
            </select>
            <Button type="submit" size="sm" variant="outline">
              Show
            </Button>
          </form>
        )}
      </div>

      <p className="text-sm text-muted-foreground">
        {days === 1
          ? dayRange.format(asDate(from))
          : dayRange.formatRange(asDate(from), asDate(to))}
        {branch ? ` at ${branch.name}` : ""}, compared with {before}.
      </p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <StatTile
          label="Invoiced"
          {...money(sales.invoiced)}
          delta={
            <Delta
              current={sales.invoiced}
              previous={sales.previous.invoiced}
              comparedWith={before}
            />
          }
          note={plural(sales.invoices, "invoice")}
        />
        <StatTile
          label="Collected"
          {...money(sales.collected)}
          delta={
            <Delta
              current={sales.collected}
              previous={sales.previous.collected}
              comparedWith={before}
            />
          }
          note="Payments received"
        />
        <StatTile
          label="Due now"
          {...money(sales.due)}
          note={
            sales.dueInvoices === 0
              ? "Every invoice is paid"
              : `On ${plural(sales.dueInvoices, "invoice")}, whenever issued`
          }
        />
        {appointments && (
          <>
            <StatTile
              label="Appointments"
              value={String(appointments.booked)}
              delta={
                <Delta
                  current={appointments.booked}
                  previous={appointments.previous.booked}
                  comparedWith={before}
                />
              }
              note={`${appointments.completed} completed · ${appointments.upcoming} still ahead`}
            />
            <StatTile
              label="No-shows"
              value={String(appointments.noShows)}
              delta={
                <Delta
                  current={appointments.noShows}
                  previous={appointments.previous.noShows}
                  comparedWith={before}
                  upIsGood={false}
                />
              }
              note={`${appointments.cancelled} cancelled`}
            />
          </>
        )}
        <StatTile
          label="New customers"
          value={String(customers.added)}
          delta={
            <Delta
              current={customers.added}
              previous={customers.previousAdded}
              comparedWith={before}
            />
          }
          note={`${customers.total} in all${branch ? ", across the business" : ""}`}
        />
      </div>

      {days > 1 && <DailyChart days={sales.days} currency={currency} />}
    </section>
  );
}

async function Dashboard({
  searchParams,
}: {
  searchParams: PageProps<"/dashboard">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/dashboard");
  const params = await searchParams;
  const modules = [...ctx.enabledModules]
    .filter(isModuleKey)
    .map((key) => moduleRegistry[key])
    .filter((m) => m.kind === "sellable" || m.kind === "addon");

  return (
    <div className="flex flex-col gap-8 px-4 py-8 sm:px-8">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">
          {ctx.tenant.displayName}
        </h1>
        <p className="text-sm text-muted-foreground">Signed in as {ctx.email}</p>
      </div>

      {ctx.tenant.status !== "active" && (
        <p
          role="alert"
          className="rounded-lg border border-amber-500/50 bg-amber-50 p-4 text-sm dark:bg-amber-950"
        >
          This business is {ctx.tenant.status}. Contact MakerZone support to reactivate it.
        </p>
      )}

      <SetupChecklist ctx={ctx} />

      <Figures ctx={ctx} params={params} />

      <section aria-labelledby="plan" className="flex flex-col gap-2">
        <h2 id="plan" className="font-heading text-lg font-semibold">
          Your plan
        </h2>
        <SubscriptionCard ctx={ctx} />
      </section>

      <section aria-labelledby="usage" className="flex flex-col gap-3">
        <h2 id="usage" className="font-heading text-lg font-semibold">
          At a glance
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <UsageTile ctx={ctx} metric="users" label="Team members" />
          <UsageTile ctx={ctx} metric="branches" label="Branches" />
        </div>
      </section>

      <section aria-labelledby="modules" className="flex flex-col gap-2">
        <h2 id="modules" className="font-heading text-lg font-semibold">
          Modules
        </h2>
        {modules.length === 0 ? (
          <p className="text-sm text-muted-foreground">Only the core features for now.</p>
        ) : (
          <ul className="flex flex-wrap gap-2 text-sm">
            {modules.map((m) => (
              <li key={m.key} className="rounded-full border px-3 py-1">
                {m.name}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function DashboardPage(props: PageProps<"/dashboard">) {
  return (
    <Suspense fallback={<p className="px-8 py-8 text-sm text-muted-foreground">Loading…</p>}>
      <Dashboard searchParams={props.searchParams} />
    </Suspense>
  );
}
