import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { UpgradeYourPlan } from "@/components/shared/upgrade-link";
import { Card, CardContent } from "@/components/ui/card";
import { limitFor } from "@/modules/tenants";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { CustomerForm } from "../customer-form";

export const metadata: Metadata = { title: "Add a customer" };

async function NewCustomer() {
  const ctx = await requireWorkspacePage("/customers/new");
  if (ctx.tenant.status !== "active" || !ctx.permissions.has("core.customer.create")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You can&apos;t add customers to this business.
      </p>
    );
  }
  const { hard } = limitFor(ctx, "customers");
  if (hard !== null && (ctx.usage.customers ?? 0) >= hard) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        Your plan allows {hard.toLocaleString("en-IN")} customers.{" "}
        <UpgradeYourPlan canSeePlan={ctx.permissions.has("business_admin.subscription.view")} /> to
        add more.
      </p>
    );
  }
  return (
    <Card>
      <CardContent className="pt-6">
        <CustomerForm customer={null} />
      </CardContent>
    </Card>
  );
}

export default function NewCustomerPage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/customers" className="text-sm text-muted-foreground hover:text-foreground">
        ← Customers
      </Link>
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Add a customer</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <NewCustomer />
      </Suspense>
    </div>
  );
}
