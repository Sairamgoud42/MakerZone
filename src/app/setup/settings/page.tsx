import type { Metadata } from "next";
import { Suspense } from "react";

import { SETUP_TEMPLATES } from "@/modules/tenants";
import { getTenantSetup } from "@/modules/tenants/server";

import { StepLoading, StepShell } from "../_components/step-shell";
import { requireSetupPage } from "../_lib/require-setup";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Business settings" };

async function SettingsStep() {
  const { ctx } = await requireSetupPage();
  const setup = await getTenantSetup(ctx.client, ctx.tenant.id);
  // Saved values first, else the defaults for this type of business.
  const booking = { ...SETUP_TEMPLATES[setup.businessType].booking };
  for (const [key, value] of Object.entries(setup.settings.booking)) {
    if (value !== undefined) booking[key as keyof typeof booking] = value;
  }

  return (
    <StepShell
      slug="settings"
      description="How you charge tax, number invoices and take bookings. We filled in sensible defaults for your type of business."
    >
      <SettingsForm
        initial={{
          timezone: setup.settings.timezone,
          currency: setup.settings.currency,
          taxMode: setup.settings.taxMode,
          invoicePrefix: setup.settings.invoicePrefix ?? "INV",
          ...booking,
        }}
        showBookingRules={ctx.enabledModules.has("appointments")}
      />
    </StepShell>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<StepLoading />}>
      <SettingsStep />
    </Suspense>
  );
}
