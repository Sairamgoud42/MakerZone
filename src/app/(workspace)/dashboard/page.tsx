import type { Metadata } from "next";
import {
  AlertTriangle,
  CalendarDays,
  Circle,
  CircleCheck,
  Clock,
  Hourglass,
  Receipt,
  Store,
  UserPlus,
  Users,
  UserX,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { FilterTabs } from "@/components/shared/filter-tabs";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { StatCard } from "@/components/shared/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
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
import { Delta, moneyFigure } from "./figures";

export const metadata: Metadata = { title: "Dashboard" };

type SearchParams = Awaited<PageProps<"/dashboard">["searchParams"]>;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });
const dayRange = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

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
        <CircleCheck aria-hidden className="size-4 text-success" />
        {plan} plan, renews {date.format(new Date(sub.currentPeriodEnd))}.
      </p>
    );
  }
  return (
    <p className="flex items-center gap-2 text-sm text-warning">
      <AlertTriangle aria-hidden className="size-4" />
      {plan} plan: {status.replace("_", " ")}.{" "}
      {status === "read_only"
        ? "You can look things up, but not make changes until it is renewed."
        : "Renew it to keep using MakerZone."}
    </p>
  );
}

function UsageTile({
  ctx,
  metric,
  label,
  icon,
}: {
  ctx: RequestContext;
  metric: string;
  label: string;
  icon: LucideIcon;
}) {
  const used = ctx.usage[metric] ?? 0;
  const { hard } = limitFor(ctx, metric);
  return (
    <StatCard
      label={label}
      icon={icon}
      value={
        <>
          {used}
          {hard !== null && <span className="text-base text-muted-foreground"> of {hard}</span>}
        </>
      }
    />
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
      className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-card p-4 shadow-xs"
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
        <FilterTabs
          label="Period"
          items={DASHBOARD_PERIODS.map((p) => ({
            href: href(p),
            label: DASHBOARD_PERIOD_LABELS[p],
            current: p === period,
          }))}
        />
        {mine.length > 1 && (
          <form action="/dashboard" className="flex items-center gap-2 text-sm">
            <input type="hidden" name="period" value={period} />
            <NativeSelect name="branch" defaultValue={branch?.id ?? ""} aria-label="Branch">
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
        <StatCard
          label="Invoiced"
          icon={Receipt}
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
        <StatCard
          label="Collected"
          icon={Wallet}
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
        <StatCard
          label="Due now"
          icon={Hourglass}
          {...money(sales.due)}
          note={
            sales.dueInvoices === 0
              ? "Every invoice is paid"
              : `On ${plural(sales.dueInvoices, "invoice")}, whenever issued`
          }
        />
        {appointments && (
          <>
            <StatCard
              label="Appointments"
              icon={CalendarDays}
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
            <StatCard
              label="No-shows"
              icon={UserX}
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
        <StatCard
          label="New customers"
          icon={UserPlus}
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
    <PageContainer>
      <PageHeader title={ctx.tenant.displayName} description={`Signed in as ${ctx.email}`} />

      {ctx.tenant.status !== "active" && (
        <p role="alert" className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
          This business is {ctx.tenant.status}. Contact MakerZone support to reactivate it.
        </p>
      )}

      <SetupChecklist ctx={ctx} />

      <Figures ctx={ctx} params={params} />

      <section aria-labelledby="usage" className="flex flex-col gap-3">
        <h2 id="usage" className="font-heading text-lg font-semibold">
          At a glance
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <UsageTile ctx={ctx} metric="users" label="Team members" icon={Users} />
          <UsageTile ctx={ctx} metric="branches" label="Branches" icon={Store} />
        </div>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <SectionCard title="Your plan">
          <SubscriptionCard ctx={ctx} />
        </SectionCard>
        <SectionCard title="Modules">
          {modules.length === 0 ? (
            <p className="text-sm text-muted-foreground">Only the core features for now.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {modules.map((m) => (
                <li key={m.key}>
                  <Badge variant="secondary">{m.name}</Badge>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </PageContainer>
  );
}

export default function DashboardPage(props: PageProps<"/dashboard">) {
  return (
    <Suspense
      fallback={
        <PageContainer>
          <CardSkeleton />
        </PageContainer>
      }
    >
      <Dashboard searchParams={props.searchParams} />
    </Suspense>
  );
}
