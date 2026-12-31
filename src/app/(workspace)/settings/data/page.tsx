import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { AppError } from "@/lib/errors";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { DATA_EXPORT_DAYS, DATA_EXPORTS_PER_DAY, isExportOpen } from "@/modules/privacy";
import { getAccountDeletion, listDataExports } from "@/modules/privacy/server";
import { requireAccess } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { AccountDeletionPanel } from "./account-deletion";
import { DataExportList, RequestExportButton } from "./data-exports";

export const metadata: Metadata = { title: "Your data" };

// Asking for an export starts it straight away, for up to 40 seconds.
export const maxDuration = 60;

async function DataPage() {
  const ctx = await requireWorkspacePage("/settings/data");
  try {
    requireAccess(ctx, {
      module: "business_admin",
      permission: "business_admin.settings.view",
      allowInactiveSubscription: true,
    });
  } catch (error) {
    if (error instanceof AppError) {
      return (
        <p role="alert" className="text-sm text-muted-foreground">
          You don&apos;t have access to the business settings.
        </p>
      );
    }
    throw error;
  }
  if (!ctx.membership.isOwner) {
    return (
      <p
        className="rounded-xl border bg-card p-3 text-sm text-muted-foreground"
        data-testid="owners-only"
      >
        Only the business&apos;s owners can export or delete its data. Ask an owner if you need a
        copy.
      </p>
    );
  }
  const [exports, deletion, timeZone] = await Promise.all([
    listDataExports(ctx.client, ctx.tenant.id),
    getAccountDeletion(ctx.client, ctx.tenant.id),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const open = exports.some(isExportOpen);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <SectionCard
        title="Export all data"
        description="A copy of everything your business keeps in MakerZone, to keep or to move elsewhere."
        className="flex flex-col gap-4"
      >
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>
            Customers, appointments, invoices, payments, services, staff, settings and the rest:
            each as a spreadsheet (CSV) and as JSON.
          </li>
          <li>Your team, and the files you uploaded.</li>
          <li>
            One ZIP file, or several of up to 45 MB for a big business. You can download them for{" "}
            {DATA_EXPORT_DAYS} days.
          </li>
          <li>
            It holds your customers&apos; personal details: keep it safe. Up to{" "}
            {DATA_EXPORTS_PER_DAY} exports a day.
          </li>
        </ul>
        <RequestExportButton disabled={open} />
        {open && (
          <p className="text-sm text-muted-foreground">
            An export is being prepared. You can ask for another once it is done.
          </p>
        )}
      </SectionCard>
      <SectionCard title="Your exports" description="The latest 10.">
        <DataExportList exports={exports} timeZone={timeZone} />
      </SectionCard>
      <SectionCard
        title="Delete this business"
        description="Close your account and delete the business's data from MakerZone."
        className="flex flex-col gap-4 border-destructive/30"
      >
        <AccountDeletionPanel state={deletion} timeZone={timeZone} />
      </SectionCard>
    </div>
  );
}

export default function Page() {
  return (
    <PageContainer>
      <PageHeader title="Your data" help="settings.data" />
      <Suspense fallback={<CardSkeleton />}>
        <DataPage />
      </Suspense>
    </PageContainer>
  );
}
