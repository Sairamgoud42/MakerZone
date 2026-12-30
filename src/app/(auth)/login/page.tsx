import type { Metadata } from "next";
import { Suspense } from "react";

import { FormSkeleton } from "@/components/shared/loading-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-xl">Sign in</h1>
        </CardTitle>
        <CardDescription>Welcome back. Sign in to your workspace.</CardDescription>
      </CardHeader>
      <CardContent>
        {/* Reads ?next and ?error, which are request data: stream it (Cache Components). */}
        <Suspense fallback={<FormSkeleton fields={2} />}>
          <LoginForm />
        </Suspense>
      </CardContent>
    </Card>
  );
}
