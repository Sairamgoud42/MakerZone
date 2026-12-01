import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { listUsageAlerts } from "@/modules/saas/server";

import { UsageMeter } from "@/components/shared/usage-meter";
import { requireAdminPage } from "../_lib/require-admin";

export const metadata: Metadata = { title: "Usage" };

async function Alerts() {
  const ctx = await requireAdminPage();
  const alerts = await listUsageAlerts(ctx.client);

  if (alerts.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No business is at a warning level or limit right now.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              Business
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Metric
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Usage
            </th>
          </tr>
        </thead>
        <tbody>
          {alerts.map((a) => (
            <tr key={`${a.tenantId}-${a.metric}`} className="border-t align-top">
              <td className="px-4 py-2">
                <Link href={`/tenants/${a.tenantId}`} className="font-medium hover:underline">
                  {a.displayName}
                </Link>
                <div className="text-xs text-muted-foreground">{a.slug}</div>
              </td>
              <td className="px-4 py-2">{a.metricName}</td>
              <td className="px-4 py-2">
                <UsageMeter used={a.used} soft={a.soft} hard={a.hard} unit={a.unit} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function UsagePage() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-10">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Usage</h1>
        <p className="text-sm text-muted-foreground">
          Active businesses at or past a warning level or hard limit, the fullest first. Open a
          business to raise a limit for it.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Alerts />
      </Suspense>
    </div>
  );
}
