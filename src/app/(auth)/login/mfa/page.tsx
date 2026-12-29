import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeNextPath } from "@/lib/http";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getMfaStatus, needsMfaCode } from "@/modules/auth/server";

import { signOutFormAction } from "../../actions";
import { LoginCodeForm } from "./login-code-form";

export const metadata: Metadata = { title: "Enter your code", robots: { index: false } };

// /login/mfa?next=: the authenticator code after the password (Task 11.9).
async function CodeStep({ searchParams }: PageProps<"/login/mfa">) {
  const { next } = await searchParams;
  const target = safeNextPath(typeof next === "string" ? next : undefined);
  const client = await createSupabaseServerClient();
  const { data } = await client.auth.getClaims();
  if (!data?.claims.sub) redirect(`/login?next=${encodeURIComponent(target)}`);
  const status = await getMfaStatus(client);
  if (!needsMfaCode(status) || !status.verifiedFactorId) redirect(target);

  return (
    <div className="flex flex-col gap-4">
      <LoginCodeForm factorId={status.verifiedFactorId} next={target} />
      <form action={signOutFormAction}>
        <button
          type="submit"
          className="text-sm text-muted-foreground underline underline-offset-4"
        >
          Not you? Sign out
        </button>
      </form>
    </div>
  );
}

export default function LoginCodePage(props: PageProps<"/login/mfa">) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-xl">Enter your code</h1>
        </CardTitle>
        <CardDescription>
          Open your authenticator app and enter the 6-digit code it shows for MakerZone.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Suspense fallback={null}>
          <CodeStep {...props} />
        </Suspense>
      </CardContent>
    </Card>
  );
}
