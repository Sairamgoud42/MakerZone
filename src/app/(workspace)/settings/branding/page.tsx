import type { Metadata } from "next";
import { Suspense } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="flex flex-col gap-6">
      {!canEdit && (
        <p className="rounded-lg border p-3 text-sm text-muted-foreground">
          {ctx.tenant.status === "active"
            ? "You can view the branding. Ask an owner or admin to change it."
            : "This business is not active, so its branding cannot be changed."}
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Logo and favicon</h2>
          </CardTitle>
          <CardDescription>
            Shown on your booking page, store, emails and invoices. Changes apply as soon as you
            upload.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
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
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Colours and names</h2>
          </CardTitle>
          <CardDescription>
            Your main colour is used for buttons and links your customers see.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BrandingSettingsForm
            branding={branding}
            businessName={ctx.tenant.displayName}
            disabled={!canEdit}
          />
        </CardContent>
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Branding</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <BrandingSettingsPage />
      </Suspense>
    </div>
  );
}
