import type { Metadata } from "next";
import { AlertTriangle, Circle, CircleCheck, Clock } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { moduleRegistry, isModuleKey } from "@/modules/registry";
import { effectiveSubscriptionStatus, limitFor, onboardingChecklist } from "@/modules/tenants";
import { getOnboardingProgress, type RequestContext } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../_lib/require-workspace";

export const metadata: Metadata = { title: "Dashboard" };

const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });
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

async function Dashboard() {
  const ctx = await requireWorkspacePage("/dashboard");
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

export default function DashboardPage() {
  return (
    <Suspense fallback={<p className="px-8 py-8 text-sm text-muted-foreground">Loading…</p>}>
      <Dashboard />
    </Suspense>
  );
}
