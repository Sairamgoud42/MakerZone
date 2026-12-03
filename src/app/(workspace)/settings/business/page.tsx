import type { Metadata } from "next";
import { Suspense } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="flex flex-col gap-6">
      {!canEdit && (
        <p className="rounded-lg border p-3 text-sm text-muted-foreground">
          {ctx.tenant.status === "active"
            ? "You can view these settings. Ask an owner or admin to change them."
            : "This business is not active, so its settings cannot be changed."}
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Business profile</h2>
          </CardTitle>
          <CardDescription>
            Shown on invoices and your booking page at{" "}
            <span className="font-mono">
              {data.profile.slug}.{publicEnv.NEXT_PUBLIC_PLATFORM_DOMAIN}
            </span>
            .
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm profile={data.profile} disabled={!canEdit} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Settings</h2>
          </CardTitle>
          <CardDescription>
            Region, formats, financial year, tax and invoice numbering for the whole business.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SettingsForm
            settings={data.settings}
            disabled={!canEdit}
            showBookingRules={ctx.enabledModules.has("appointments")}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Discounts</h2>
          </CardTitle>
          <CardDescription>
            Discounts are taken off before tax, per line or on the whole bill.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DiscountSettingsForm
            limit={discounts.discountApprovalPercent}
            disabled={!canEdit || !ctx.membership.allBranches}
          />
        </CardContent>
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Business settings</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <BusinessSettingsPage />
      </Suspense>
    </div>
  );
}
