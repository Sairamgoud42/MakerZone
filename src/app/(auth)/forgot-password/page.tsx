import type { Metadata } from "next";
import { Suspense } from "react";

import { BusinessMark } from "@/components/shared/business-mark";
import { FormSkeleton } from "@/components/shared/loading-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { brandStyle } from "@/lib/theme/brand";

import { brandedBusiness } from "../branded-business";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = { title: "Reset your password" };

// ?business=<slug> (Task 12.5): from a business's team sign-in. Its branding
// here, and on the email when the address belongs to its team.
async function BrandedForm({ searchParams }: Pick<PageProps<"/forgot-password">, "searchParams">) {
  const site = await brandedBusiness((await searchParams).business);
  return (
    <div style={brandStyle(site?.primaryColour)} className="flex flex-col gap-4">
      {site && (
        <div className="flex items-center gap-2 text-sm font-medium">
          <BusinessMark business={site} />
          {site.displayName}
        </div>
      )}
      <ForgotPasswordForm business={site?.slug} />
    </div>
  );
}

export default function ForgotPasswordPage({ searchParams }: PageProps<"/forgot-password">) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-xl">Reset your password</h1>
        </CardTitle>
        <CardDescription>We will email you a link to choose a new password.</CardDescription>
      </CardHeader>
      <CardContent>
        {/* Reads ?business, which is request data: stream it (Cache Components). */}
        <Suspense fallback={<FormSkeleton fields={1} />}>
          <BrandedForm searchParams={searchParams} />
        </Suspense>
      </CardContent>
    </Card>
  );
}
