import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent } from "@/components/ui/card";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { branchChoices, loginChoices } from "../_lib/choices";
import { StaffForm } from "../staff-form";

export const metadata: Metadata = { title: "Add a staff member" };

async function NewStaff() {
  const ctx = await requireWorkspacePage("/staff/new");
  if (ctx.tenant.status !== "active" || !ctx.permissions.has("core.staff.create")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You can&apos;t add staff to this business.
      </p>
    );
  }
  const [branches, logins] = await Promise.all([branchChoices(ctx), loginChoices(ctx)]);
  return (
    <Card>
      <CardContent className="pt-6">
        <StaffForm staff={null} branches={branches} logins={logins} />
      </CardContent>
    </Card>
  );
}

export default function NewStaffPage() {
  return (
    <PageContainer>
      <PageHeader title="Add a staff member" breadcrumbs={[{ label: "Staff", href: "/staff" }]} />
      <Suspense fallback={<CardSkeleton />}>
        <NewStaff />
      </Suspense>
    </PageContainer>
  );
}
