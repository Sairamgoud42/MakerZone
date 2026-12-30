import type { Metadata } from "next";
import { Flag } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { SectionCard } from "@/components/shared/section-card";
import { StatusBadge } from "@/components/shared/status-badge";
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
import { listFlags, type AdminFlag } from "@/modules/saas/server";

import { requireAdminPage } from "../_lib/require-admin";
import { FLAG_TYPE_LABEL } from "../_lib/labels";
import { NewFlagForm } from "./flag-forms";

export const metadata: Metadata = { title: "Feature flags" };

/** One line saying who gets the flag. */
function summary(f: AdminFlag): string {
  const parts = [
    f.global
      ? `${f.global.enabled ? "On" : "Off"} for ${f.global.rolloutPercent === null ? "everyone" : `${f.global.rolloutPercent}%`}`
      : `${f.defaultEnabled ? "On" : "Off"} by default`,
  ];
  if (f.plans.length) parts.push(`${f.plans.length} plan rule${f.plans.length === 1 ? "" : "s"}`);
  if (f.tenants.length)
    parts.push(`${f.tenants.length} business rule${f.tenants.length === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

async function Flags() {
  const ctx = await requireAdminPage();
  const flags = await listFlags(ctx.client);
  return (
    <>
      {flags.length === 0 ? (
        <EmptyState icon={Flag}>No feature flags yet.</EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              {["Flag", "Type", "Who gets it"].map((h) => (
                <TableHead key={h} scope="col">
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {flags.map((f) => (
              <TableRow key={f.key} className="[&>td]:align-top">
                <TableCell>
                  <Link href={`/flags/${f.key}`} className="font-mono hover:underline">
                    {f.key}
                  </Link>
                  <div className="text-xs text-muted-foreground">{f.description}</div>
                </TableCell>
                <TableCell>
                  <StatusBadge tone="neutral">{FLAG_TYPE_LABEL[f.type]}</StatusBadge>
                </TableCell>
                <TableCell>{summary(f)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {ctx.role === "super_admin" && (
        <SectionCard title="New flag" className="flex flex-col gap-3">
          <NewFlagForm />
          <p className="text-xs text-muted-foreground">
            Release and beta flags start off; kill switches start on and are switched off when a
            risky path misbehaves.
          </p>
        </SectionCard>
      )}
    </>
  );
}

export default function FlagsPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Feature flags"
        description={
          <>
            Who gets a feature: a business rule wins over its plan&apos;s rule, which wins over the
            global rule (optionally a percentage rollout), then the default. Changes apply at once.
          </>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <Flags />
      </Suspense>
    </PageContainer>
  );
}
