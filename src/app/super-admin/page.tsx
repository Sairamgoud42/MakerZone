import {
  BadgeCheck,
  BellRing,
  Building2,
  CircleX,
  CreditCard,
  Hourglass,
  IndianRupee,
  LifeBuoy,
  ListChecks,
  TrendingUp,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { CardSkeleton } from "@/components/shared/loading-state";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { PageContainer } from "@/components/shared/page-container";
import { StatCard } from "@/components/shared/stat-card";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { getAdminDashboard } from "@/modules/saas/server";

import { SignupsChart } from "./_components/signups-chart";
import { SubscriptionStatusBadge, TenantStatusBadge } from "./_components/status-badge";
import { requireAdminPage } from "./_lib/require-admin";

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const number = new Intl.NumberFormat("en-IN");
const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** Signed in, platform admin, MFA passed: otherwise sign in / verify / 404. */
async function Dashboard() {
  const ctx = await requireAdminPage();
  const d = await getAdminDashboard(ctx.client);
  const queueTrouble = d.health.notificationsDead24h + d.health.outboxDead;

  return (
    <PageContainer>
      <PageHeader
        title="Dashboard"
        description={
          <span data-testid="admin-identity">
            {ctx.email} · {ctx.role === "super_admin" ? "Super Admin" : "Support Admin"} · updated{" "}
            {dateTime.format(new Date(d.generatedAt))}
          </span>
        }
      />

      <section aria-labelledby="businesses" className="flex flex-col gap-3">
        <h2 id="businesses" className="font-heading text-lg font-semibold">
          Businesses
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Businesses"
            icon={Building2}
            value={number.format(d.businesses.total)}
            note={`${d.businesses.active} active · ${d.businesses.suspended} suspended`}
          />
          <StatCard
            label="On a trial"
            icon={Hourglass}
            value={number.format(d.subscriptions.trialing)}
            note={`${d.subscriptions.trialsEnding7d} ending within 7 days`}
          />
          <StatCard
            label={d.revenue ? "Paying" : "Active plans"}
            icon={BadgeCheck}
            value={number.format(d.revenue ? d.revenue.paying : d.subscriptions.active)}
            note={`${d.subscriptions.pastDue + d.subscriptions.grace} overdue · ${d.subscriptions.readOnly} read-only`}
          />
          <StatCard
            label="New in 30 days"
            icon={UserPlus}
            value={number.format(d.growth.signups30d)}
            note={`${d.growth.signups7d} in 7 days · ${d.growth.churned30d} churned`}
          />
        </div>
        <SignupsChart days={d.growth.signupsDaily} />
      </section>

      <section aria-labelledby="billing" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="billing" className="font-heading text-lg font-semibold">
            {d.revenue ? "Revenue and billing" : "Billing"}
          </h2>
          <span className="flex gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/payments">Payments</Link>
            </Button>
            {d.revenue && (
              <Button asChild variant="outline" size="sm">
                <Link href="/revenue">Revenue</Link>
              </Button>
            )}
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {/* Revenue analytics are Super Admins' (§15.3): null for Support Admins. */}
          {d.revenue && (
            <>
              <StatCard
                label="MRR"
                icon={IndianRupee}
                value={rupees.format(d.revenue.mrr)}
                note="What paying plans are charged a month, GST-exclusive"
              />
              <StatCard
                icon={TrendingUp}
                label="ARR"
                value={rupees.format(d.revenue.arr)}
                note="MRR × 12"
              />
            </>
          )}
          <StatCard
            label="Failed payments (30 days)"
            icon={CreditCard}
            value={
              d.billing.failedPayments30d === null
                ? null
                : number.format(d.billing.failedPayments30d)
            }
            status={(d.billing.failedPayments30d ?? 0) > 0 ? "warning" : undefined}
            note="Renewals that failed or didn't arrive"
          />
          <StatCard
            label="Open support tickets"
            icon={LifeBuoy}
            value={d.billing.openTickets === null ? null : number.format(d.billing.openTickets)}
            note={
              <Link href="/support" className="underline">
                Open the queue
              </Link>
            }
          />
        </div>
      </section>

      <section aria-labelledby="health" className="flex flex-col gap-3">
        <h2 id="health" className="font-heading text-lg font-semibold">
          System health
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Notifications waiting"
            icon={BellRing}
            value={number.format(d.health.notificationsOverdue)}
            status={d.health.notificationsOverdue > 0 ? "warning" : "good"}
            note={d.health.notificationsOverdue > 0 ? "Overdue by 5+ minutes" : "On time"}
          />
          <StatCard
            label="Failed for good"
            icon={CircleX}
            value={number.format(queueTrouble)}
            status={queueTrouble > 0 ? "warning" : "good"}
            note={`${d.health.notificationsDead24h} notifications (24 h) · ${d.health.outboxDead} events`}
          />
          <StatCard
            label="Events pending"
            icon={ListChecks}
            value={number.format(d.health.outboxPending)}
            note="Outbox"
          />
        </div>
      </section>

      <section aria-labelledby="recent" className="flex flex-col gap-3">
        <h2 id="recent" className="font-heading text-lg font-semibold">
          Recent sign-ups
        </h2>
        {d.recentBusinesses.length === 0 ? (
          <EmptyState icon={Building2}>No businesses yet.</EmptyState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Business</TableHead>
                <TableHead scope="col">Type</TableHead>
                <TableHead scope="col">Plan</TableHead>
                <TableHead scope="col">Status</TableHead>
                <TableHead scope="col">Signed up</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.recentBusinesses.map((b) => (
                <TableRow key={b.id}>
                  <TableCell>
                    <span className="font-medium">{b.displayName}</span>{" "}
                    <span className="text-muted-foreground">{b.slug}</span>
                  </TableCell>
                  <TableCell className="capitalize">{b.businessType}</TableCell>
                  <TableCell className="capitalize">{b.planKey ?? "—"}</TableCell>
                  <TableCell>
                    {b.status !== "active" ? (
                      <TenantStatusBadge status={b.status} />
                    ) : b.subscriptionStatus ? (
                      <SubscriptionStatusBadge status={b.subscriptionStatus} />
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">
                    {dateTime.format(new Date(b.createdAt))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </PageContainer>
  );
}

export default function SuperAdminHome() {
  return (
    <Suspense
      fallback={
        <PageContainer>
          <CardSkeleton />
        </PageContainer>
      }
    >
      <Dashboard />
    </Suspense>
  );
}
