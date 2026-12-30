import type { Metadata } from "next";
import { Gauge } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { listUsageAlerts } from "@/modules/saas/server";

import { UsageMeter } from "@/components/shared/usage-meter";
import { requireAdminPage } from "../_lib/require-admin";

export const metadata: Metadata = { title: "Usage" };

async function Alerts() {
  const ctx = await requireAdminPage();
  const alerts = await listUsageAlerts(ctx.client);

  if (alerts.length === 0) {
    return (
      <EmptyState icon={Gauge}>No business is at a warning level or limit right now.</EmptyState>
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Business</TableHead>
          <TableHead scope="col">Metric</TableHead>
          <TableHead scope="col">Usage</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {alerts.map((a) => (
          <TableRow key={`${a.tenantId}-${a.metric}`} className="[&>td]:align-top">
            <TableCell>
              <Link href={`/tenants/${a.tenantId}`} className="font-medium hover:underline">
                {a.displayName}
              </Link>
              <div className="text-xs text-muted-foreground">{a.slug}</div>
            </TableCell>
            <TableCell>{a.metricName}</TableCell>
            <TableCell>
              <UsageMeter used={a.used} soft={a.soft} hard={a.hard} unit={a.unit} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default function UsagePage() {
  return (
    <PageContainer>
      <PageHeader
        title="Usage"
        description={
          <>
            Active businesses at or past a warning level or hard limit, the fullest first. Open a
            business to raise a limit for it.
          </>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <Alerts />
      </Suspense>
    </PageContainer>
  );
}
