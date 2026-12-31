import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { FormSkeleton } from "@/components/shared/loading-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeNextPath } from "@/lib/http";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getMfaStatus, needsMfaCode } from "@/modules/auth/server";
import { slugSchema } from "@/modules/tenants";

import { signOutFormAction } from "../../actions";
import { LoginCodeForm } from "./login-code-form";

export const metadata: Metadata = { title: "Enter your code", robots: { index: false } };

// /login/mfa?next=: the authenticator code after the password (Task 11.9).
async function CodeStep({ searchParams }: PageProps<"/login/mfa">) {
  const { next, business } = await searchParams;
  // From a business's team sign-in (Task 12.5): it opens after the code.
  const slug = slugSchema.safeParse(business);
  const target = safeNextPath(typeof next === "string" ? next : undefined);
  const client = await createSupabaseServerClient();
  const { data } = await client.auth.getClaims();
  if (!data?.claims.sub) redirect(`/login?next=${encodeURIComponent(target)}`);
  const status = await getMfaStatus(client);
  if (!needsMfaCode(status) || !status.verifiedFactorId) redirect(target);

  return (
    <div className="flex flex-col gap-4">
      <LoginCodeForm
        factorId={status.verifiedFactorId}
        next={target}
        business={slug.success ? slug.data : undefined}
      />
      <form action={signOutFormAction}>
        <Button type="submit" variant="ghost" className="w-full text-muted-foreground">
          Not you? Sign out
        </Button>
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
        <Suspense fallback={<FormSkeleton fields={1} />}>
          <CodeStep {...props} />
        </Suspense>
      </CardContent>
    </Card>
  );
}
