import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { getAdminPageState } from "@/modules/saas/server";

import { signOutFormAction } from "../(auth)/actions";

/** Signed in, platform admin, MFA passed: otherwise sign in / verify / 404. */
async function Dashboard() {
  const state = await getAdminPageState();
  if (state.status === "signed_out") redirect("/login?next=/");
  if (state.status === "not_admin") notFound();
  if (state.status === "needs_mfa") redirect("/mfa");
  const { ctx } = state;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-10">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground" data-testid="admin-identity">
            {ctx.email} · {ctx.role === "super_admin" ? "Super Admin" : "Support Admin"}
          </p>
        </div>
        <form action={signOutFormAction}>
          <Button type="submit" variant="outline" size="sm">
            Sign out
          </Button>
        </form>
      </div>
      <p className="text-muted-foreground">
        Platform metrics, businesses and plans arrive in the next Phase 4 tasks.
      </p>
    </div>
  );
}

export default function SuperAdminHome() {
  return (
    <Suspense fallback={null}>
      <Dashboard />
    </Suspense>
  );
}
