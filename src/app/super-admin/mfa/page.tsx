import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getMfaStatus } from "@/modules/auth/server";
import { getAdminPageState } from "@/modules/saas/server";

import { MfaForm } from "./mfa-form";

export const metadata: Metadata = { title: "Verify it's you" };

async function Mfa() {
  const state = await getAdminPageState();
  if (state.status === "signed_out") redirect("/login?next=/");
  if (state.status === "not_admin") notFound();
  if (state.status === "ok") redirect("/");

  const status = await getMfaStatus(await createSupabaseServerClient());
  const enrolled = status.verifiedFactorId !== null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-xl">{enrolled ? "Verify it's you" : "Set up your authenticator"}</h1>
        </CardTitle>
        <CardDescription>
          {enrolled
            ? "Enter the 6-digit code from your authenticator app."
            : "The admin portal needs two-step verification. Scan the code with an authenticator app (Google Authenticator, 1Password, Authy…), then enter the 6-digit code it shows."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <MfaForm factorId={status.verifiedFactorId} />
      </CardContent>
    </Card>
  );
}

export default function MfaPage() {
  return (
    <div className="flex flex-1 items-start justify-center px-4 pt-8 pb-16 sm:items-center sm:pt-0">
      <div className="w-full max-w-sm">
        <Suspense fallback={<CardSkeleton cards={1} />}>
          <Mfa />
        </Suspense>
      </div>
    </div>
  );
}
