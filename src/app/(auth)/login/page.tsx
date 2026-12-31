import type { Metadata } from "next";
import { Suspense } from "react";

import { BusinessMark } from "@/components/shared/business-mark";
import { FormSkeleton } from "@/components/shared/loading-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { brandStyle } from "@/lib/theme/brand";
import { brandingImagePath } from "@/modules/tenants";

import { brandedBusiness } from "../branded-business";
import { LoginForm } from "./login-form";

// ?business=<slug> (Task 12.5): a business's team sign-in, in its branding.
export async function generateMetadata({ searchParams }: PageProps<"/login">): Promise<Metadata> {
  const site = await brandedBusiness((await searchParams).business);
  if (!site) return { title: "Sign in" };
  return {
    title: { absolute: `Sign in · ${site.displayName}` },
    ...(site.faviconVersion && {
      icons: { icon: brandingImagePath(site.slug, "favicon", site.faviconVersion) },
    }),
  };
}

async function LoginCard({ searchParams }: Pick<PageProps<"/login">, "searchParams">) {
  const site = await brandedBusiness((await searchParams).business);
  return (
    <Card style={brandStyle(site?.primaryColour)}>
      <CardHeader>
        {site && (
          <div className="mb-2">
            <BusinessMark business={site} large />
          </div>
        )}
        <CardTitle>
          <h1 className="text-xl">{site ? `Sign in to ${site.displayName}` : "Sign in"}</h1>
        </CardTitle>
        <CardDescription>
          {site
            ? "For the team. Use the email address you were invited with."
            : "Welcome back. Sign in to your workspace."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <LoginForm business={site?.slug} />
      </CardContent>
    </Card>
  );
}

function LoginCardSkeleton() {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-56" />
      </CardHeader>
      <CardContent>
        <FormSkeleton fields={2} />
      </CardContent>
    </Card>
  );
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    // Reads ?business, ?next and ?error, which are request data: stream it (Cache Components).
    <Suspense fallback={<LoginCardSkeleton />}>
      <LoginCard searchParams={searchParams} />
    </Suspense>
  );
}
