import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { ThemeToggle } from "@/components/theme-toggle";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { publicEnv } from "@/lib/env/public";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { listTrialPlans } from "@/modules/tenants/server";

import { CreateBusinessForm } from "./create-business-form";

export const metadata: Metadata = { title: "Set up your business" };

async function Onboarding() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect("/login?next=/onboarding");
  const plans = await listTrialPlans(supabase);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-xl">Set up your business</h1>
        </CardTitle>
        <CardDescription>
          Your free trial starts straight away; no card needed. You can change all of this later.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <CreateBusinessForm platformDomain={publicEnv.NEXT_PUBLIC_PLATFORM_DOMAIN} plans={plans} />
      </CardContent>
    </Card>
  );
}

/**
 * Steps 2, 3 and 5 of the wizard (§8.A): type, details, plan + free trial.
 * Creating the business starts the rest of the setup at /setup.
 */
export default function OnboardingPage() {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="flex items-center justify-between px-6 py-4">
        <span className="font-heading text-lg font-semibold tracking-tight">MakerZone</span>
        <ThemeToggle />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-8 pb-16">
        <div className="w-full max-w-xl">
          <Suspense fallback={null}>
            <Onboarding />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
