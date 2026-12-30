import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { AppError } from "@/lib/errors";
import { getBranding, requireAccess } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { BrandingSettingsForm } from "./branding-settings-form";
import { ImageUpload } from "./image-upload";

export const metadata: Metadata = { title: "Branding" };

async function BrandingSettingsPage() {
  const ctx = await requireWorkspacePage("/settings/branding");
  try {
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.view" });
  } catch (error) {
    if (error instanceof AppError) {
      return (
        <p role="alert" className="text-sm text-muted-foreground">
          You don&apos;t have access to the branding settings.
        </p>
      );
    }
    throw error;
  }
  const branding = await getBranding(ctx.client, ctx.tenant.id);
  const canEdit =
    ctx.permissions.has("business_admin.settings.update") && ctx.tenant.status === "active";

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {!canEdit && (
        <p className="rounded-xl border bg-card p-3 text-sm text-muted-foreground">
          {ctx.tenant.status === "active"
            ? "You can view the branding. Ask an owner or admin to change it."
            : "This business is not active, so its branding cannot be changed."}
        </p>
      )}
      <SectionCard
        title="Logo and favicon"
        description="Shown on your booking page, store, emails and invoices. Changes apply as soon as you upload."
        className="flex flex-col gap-6"
      >
        <ImageUpload
          kind="logo"
          tenantId={ctx.tenant.id}
          currentUrl={branding.logo?.url ?? null}
          disabled={!canEdit}
        />
        <ImageUpload
          kind="favicon"
          tenantId={ctx.tenant.id}
          currentUrl={branding.favicon?.url ?? null}
          disabled={!canEdit}
        />
      </SectionCard>
      <SectionCard
        title="Colours and names"
        description="Your main colour is used for buttons and links your customers see."
      >
        <BrandingSettingsForm
          branding={branding}
          businessName={ctx.tenant.displayName}
          disabled={!canEdit}
        />
      </SectionCard>
    </div>
  );
}

export default function Page() {
  return (
    <PageContainer>
      <PageHeader title="Branding" />
      <Suspense fallback={<CardSkeleton />}>
        <BrandingSettingsPage />
      </Suspense>
    </PageContainer>
  );
}
