import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { publicEnv } from "@/lib/env/public";
import { AppError } from "@/lib/errors";
import { getDiscountSettings } from "@/modules/core/server";
import { getBusinessSettings, requireAccess } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { DiscountSettingsForm } from "./discount-settings-form";
import { ProfileForm } from "./profile-form";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Business settings" };

async function BusinessSettingsPage() {
  const ctx = await requireWorkspacePage("/settings/business");
  try {
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.view" });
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
  const [data, discounts] = await Promise.all([
    getBusinessSettings(ctx.client, ctx.tenant.id),
    getDiscountSettings(ctx.client, ctx.tenant.id),
  ]);
  const canEdit =
    ctx.permissions.has("business_admin.settings.update") && ctx.tenant.status === "active";

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {!canEdit && (
        <p className="rounded-xl border bg-card p-3 text-sm text-muted-foreground">
          {ctx.tenant.status === "active"
            ? "You can view these settings. Ask an owner or admin to change them."
            : "This business is not active, so its settings cannot be changed."}
        </p>
      )}
      <SectionCard
        title="Business profile"
        description={
          <>
            Shown on invoices and your booking page at{" "}
            <span className="font-mono">
              {data.profile.slug}.{publicEnv.NEXT_PUBLIC_PLATFORM_DOMAIN}
            </span>
            .
          </>
        }
      >
        <ProfileForm profile={data.profile} disabled={!canEdit} />
      </SectionCard>
      <SectionCard
        title="Settings"
        description="Region, formats, financial year, tax and invoice numbering for the whole business."
      >
        <SettingsForm
          settings={data.settings}
          disabled={!canEdit}
          showBookingRules={ctx.enabledModules.has("appointments")}
        />
      </SectionCard>
      <SectionCard
        title="Discounts"
        description="Discounts are taken off before tax, per line or on the whole bill."
      >
        <DiscountSettingsForm
          limit={discounts.discountApprovalPercent}
          disabled={!canEdit || !ctx.membership.allBranches}
        />
      </SectionCard>
    </div>
  );
}

export default function Page() {
  return (
    <PageContainer>
      <PageHeader title="Business settings" help="settings" />
      <Suspense fallback={<CardSkeleton />}>
        <BusinessSettingsPage />
      </Suspense>
    </PageContainer>
  );
}
