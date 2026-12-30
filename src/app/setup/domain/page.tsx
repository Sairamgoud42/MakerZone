import type { Metadata } from "next";
import { Globe } from "lucide-react";
import { Suspense } from "react";

import { publicEnv } from "@/lib/env/public";

import { StepButtons } from "../_components/step-buttons";
import { StepLoading, StepShell } from "../_components/step-shell";
import { requireSetupPage } from "../_lib/require-setup";

export const metadata: Metadata = { title: "Booking page address" };

async function DomainStep() {
  const { ctx } = await requireSetupPage();
  const address = `${ctx.tenant.slug}.${publicEnv.NEXT_PUBLIC_PLATFORM_DOMAIN}`;

  return (
    <StepShell
      slug="domain"
      description="Customers find your booking page at this address. It is ready to share."
    >
      <div className="flex flex-col gap-6">
        <p className="flex items-center gap-3 rounded-lg border p-4">
          <Globe aria-hidden className="size-5 text-muted-foreground" />
          <span className="font-mono text-sm break-all" data-testid="booking-address">
            {address}
          </span>
        </p>
        <p className="text-sm text-muted-foreground">
          On plans that include it, you can also use your own domain (like book.yourbusiness.com)
          from Settings, Domains. The address above keeps working either way.
        </p>
        <StepButtons step="domain" continueLabel="Looks good" />
      </div>
    </StepShell>
  );
}

export default function DomainPage() {
  return (
    <Suspense fallback={<StepLoading />}>
      <DomainStep />
    </Suspense>
  );
}
