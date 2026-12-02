import type { Metadata } from "next";
import { Suspense } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessCurrency, getTaxSettings, listTaxRates } from "@/modules/core/server";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { TaxCalculator } from "./tax-calculator";
import { TaxRates } from "./tax-rates";
import { TaxSettingsForm } from "./tax-settings-form";

export const metadata: Metadata = { title: "Tax" };

async function TaxSettingsPage() {
  const ctx = await requireWorkspacePage("/settings/tax");
  if (!ctx.permissions.has("business_admin.settings.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the tax settings.
      </p>
    );
  }
  const [rates, settings, branches, currency] = await Promise.all([
    listTaxRates(ctx.client, ctx.tenant.id, { includeInactive: true }),
    getTaxSettings(ctx.client, ctx.tenant.id),
    listBranches(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const canEdit =
    ctx.tenant.status === "active" &&
    ctx.membership.allBranches &&
    ctx.permissions.has("business_admin.settings.update");
  const unregistered = branches.filter((b) => !b.gstin);

  return (
    <div className="flex flex-col gap-6">
      {unregistered.length > 0 && (
        <p className="rounded-lg border p-3 text-sm text-muted-foreground">
          {unregistered.length === branches.length
            ? "None of your branches has a GSTIN yet, so no GST is charged: bills are issued as bills of supply."
            : `${unregistered.map((b) => b.name).join(", ")} ${unregistered.length === 1 ? "has" : "have"} no GSTIN, so ${unregistered.length === 1 ? "it charges" : "they charge"} no GST.`}{" "}
          Add a GSTIN under Settings → Branches.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Tax rates</h2>
          </CardTitle>
          <CardDescription>
            Choose one per service. Within your state the rate is charged as CGST + SGST (half
            each); for a customer in another state, as IGST.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <TaxRates rates={rates} canEdit={canEdit} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Prices and rounding</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <TaxSettingsForm settings={settings} disabled={!canEdit} />
        </CardContent>
      </Card>
      {branches.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Try it</h2>
            </CardTitle>
            <CardDescription>
              See how a bill would be taxed with your rates and settings. Nothing is saved.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <TaxCalculator
              branches={branches.map((b) => ({
                id: b.id,
                name: b.name,
                stateCode: b.stateCode,
                registered: b.gstin !== null,
              }))}
              rates={rates.filter((r) => r.isActive)}
              currency={currency}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Tax</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <TaxSettingsPage />
      </Suspense>
    </div>
  );
}
