import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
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
    <PageContainer>
      <PageHeader
        title="Add a customer"
        breadcrumbs={[{ label: "Customers", href: "/customers" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <NewCustomer />
      </Suspense>
    </PageContainer>
  );
}
