import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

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
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/staff" className="text-sm text-muted-foreground hover:text-foreground">
        ← Staff
      </Link>
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Add a staff member</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <NewStaff />
      </Suspense>
    </div>
  );
}
