import type { Metadata } from "next";
import { Suspense } from "react";

import { listBranches } from "@/modules/tenants/server";

import { StepLoading, StepShell } from "../_components/step-shell";
import { requireSetupPage } from "../_lib/require-setup";
import { BranchForm } from "./branch-form";

export const metadata: Metadata = { title: "Your first branch" };

async function BranchStep() {
  const { ctx } = await requireSetupPage();
  const branches = await listBranches(ctx.client, ctx.tenant.id);
  const branch = branches.find((b) => b.isDefault) ?? branches[0];

  return (
    <StepShell
      slug="branch"
      description="Where you work and when you are open. Online bookings use these hours. You can add more branches later if your plan allows."
    >
      {branch ? (
        <BranchForm branch={branch} />
      ) : (
        <p className="text-sm text-muted-foreground">This business has no active branch.</p>
      )}
    </StepShell>
  );
}

export default function BranchPage() {
  return (
    <Suspense fallback={<StepLoading />}>
      <BranchStep />
    </Suspense>
  );
}
