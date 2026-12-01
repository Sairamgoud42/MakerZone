import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { nextWizardStep } from "@/modules/tenants";

import { requireSetupPage } from "./_lib/require-setup";

export const metadata: Metadata = { title: "Set up your business" };

/** Resume: the first unfinished step, or the dashboard when there is none. */
async function Resume(): Promise<never> {
  const { progress } = await requireSetupPage();
  const next = nextWizardStep(progress);
  redirect(next ? `/setup/${next.slug}` : "/dashboard");
}

export default function SetupPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Resume />
    </Suspense>
  );
}
