import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { getAdminDashboard, getAdminPageState } from "@/modules/saas/server";

import { signOutFormAction } from "../(auth)/actions";
import { SignupsChart } from "./_components/signups-chart";
import { StatTile } from "./_components/stat-tile";

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});
const number = new Intl.NumberFormat("en-IN");
const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** Signed in, platform admin, MFA passed: otherwise sign in / verify / 404. */
async function Dashboard() {
  const state = await getAdminPageState();
  if (state.status === "signed_out") redirect("/login?next=/");
  if (state.status === "not_admin") notFound();
  if (state.status === "needs_mfa") redirect("/mfa");
  const { ctx } = state;
  const d = await getAdminDashboard(ctx.client);
  const queueTrouble = d.health.notificationsDead24h + d.health.outboxDead;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 py-10">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground" data-testid="admin-identity">
            {ctx.email} · {ctx.role === "super_admin" ? "Super Admin" : "Support Admin"} · updated{" "}
            {dateTime.format(new Date(d.generatedAt))}
          </p>
        </div>
        <form action={signOutFormAction}>
          <Button type="submit" variant="outline" size="sm">
            Sign out
          </Button>
        </form>
      </div>

      <section aria-labelledby="businesses" className="flex flex-col gap-3">
        <h2 id="businesses" className="font-heading text-lg font-semibold">
          Businesses
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            label="Businesses"
            value={number.format(d.businesses.total)}
            detail={`${d.businesses.active} active · ${d.businesses.suspended} suspended`}
          />
          <StatTile
            label="On a trial"
            value={number.format(d.subscriptions.trialing)}
            detail={`${d.subscriptions.trialsEnding7d} ending within 7 days`}
          />
          <StatTile
            label="Paying"
            value={number.format(d.revenue.paying)}
            detail={`${d.subscriptions.pastDue + d.subscriptions.grace} overdue · ${d.subscriptions.readOnly} read-only`}
          />
          <StatTile
            label="New in 30 days"
            value={number.format(d.growth.signups30d)}
            detail={`${d.growth.signups7d} in 7 days · ${d.growth.churned30d} churned`}
          />
        </div>
        <SignupsChart days={d.growth.signupsDaily} />
      </section>

      <section aria-labelledby="revenue" className="flex flex-col gap-3">
        <h2 id="revenue" className="font-heading text-lg font-semibold">
          Revenue
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="MRR" value={rupees.format(d.revenue.mrr)} detail="GST-exclusive" />
          <StatTile label="ARR" value={rupees.format(d.revenue.arr)} detail="MRR × 12" />
          <StatTile
            label="Failed payments (30 days)"
            value={d.billing.failedPayments30d}
            detail="Tracked once online billing is live"
          />
          <StatTile
            label="Open support tickets"
            value={d.billing.openTickets}
            detail="Tracked once support is live"
          />
        </div>
      </section>

      <section aria-labelledby="health" className="flex flex-col gap-3">
        <h2 id="health" className="font-heading text-lg font-semibold">
          System health
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            label="Notifications waiting"
            value={number.format(d.health.notificationsOverdue)}
            status={d.health.notificationsOverdue > 0 ? "warning" : "good"}
            detail={d.health.notificationsOverdue > 0 ? "Overdue by 5+ minutes" : "On time"}
          />
          <StatTile
            label="Failed for good"
            value={number.format(queueTrouble)}
            status={queueTrouble > 0 ? "warning" : "good"}
            detail={`${d.health.notificationsDead24h} notifications (24 h) · ${d.health.outboxDead} events`}
          />
          <StatTile
            label="Events pending"
            value={number.format(d.health.outboxPending)}
            detail="Outbox"
          />
        </div>
      </section>

      <section aria-labelledby="recent" className="flex flex-col gap-3">
        <h2 id="recent" className="font-heading text-lg font-semibold">
          Recent sign-ups
        </h2>
        {d.recentBusinesses.length === 0 ? (
          <p className="text-sm text-muted-foreground">No businesses yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Business
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Type
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Plan
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Signed up
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.recentBusinesses.map((b) => (
                  <tr key={b.id} className="border-t">
                    <td className="px-4 py-2">
                      <span className="font-medium">{b.displayName}</span>{" "}
                      <span className="text-muted-foreground">{b.slug}</span>
                    </td>
                    <td className="px-4 py-2 capitalize">{b.businessType}</td>
                    <td className="px-4 py-2 capitalize">{b.planKey ?? "—"}</td>
                    <td className="px-4 py-2">
                      {b.status === "active"
                        ? (b.subscriptionStatus ?? "—").replace("_", " ")
                        : b.status}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground tabular-nums">
                      {dateTime.format(new Date(b.createdAt))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default function SuperAdminHome() {
  return (
    <Suspense fallback={null}>
      <Dashboard />
    </Suspense>
  );
}
