import type { Metadata } from "next";
import { Suspense } from "react";

import { getTenantSetup } from "@/modules/tenants/server";

import { StepLoading, StepShell } from "../_components/step-shell";
import { requireSetupPage } from "../_lib/require-setup";
import { BrandingForm } from "./branding-form";

export const metadata: Metadata = { title: "Logo and colours" };

async function BrandingStep() {
  const { ctx } = await requireSetupPage();
  const setup = await getTenantSetup(ctx.client, ctx.tenant.id);

  return (
    <StepShell
      slug="branding"
      description="Your colours appear on your booking page, emails and invoices. Logo upload comes with the branding settings page; you can add it there later."
    >
      <BrandingForm initial={setup.branding} businessName={setup.displayName} />
    </StepShell>
  );
}

export default function BrandingPage() {
  return (
    <Suspense fallback={<StepLoading />}>
      <BrandingStep />
    </Suspense>
  );
}
