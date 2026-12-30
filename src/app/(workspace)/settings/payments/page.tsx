import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { AppError } from "@/lib/errors";
import { getPaymentAccount } from "@/modules/core/server";
import { requireAccess } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { connectPaymentAccountAction, disconnectPaymentAccountAction } from "./actions";
import { PaymentAccountForm } from "./payment-account-form";

export const metadata: Metadata = { title: "Online payments" };

/** The business's own Razorpay account, for booking deposits (Task 10.6). */
async function PaymentsSettingsPage() {
  const ctx = await requireWorkspacePage("/settings/payments");
  try {
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.view" });
  } catch (error) {
    if (error instanceof AppError) {
      return (
        <p role="alert" className="text-sm text-muted-foreground">
          You don&apos;t have access to the payment settings.
        </p>
      );
    }
    throw error;
  }
  const account = await getPaymentAccount(ctx.client, ctx.tenant.id);
  const canManage =
    ctx.permissions.has("business_admin.settings.manage") && ctx.tenant.status === "active";

  return (
    <div className="max-w-3xl">
      <SectionCard
        title="Razorpay"
        description="Customers who book online can pay a deposit, straight into your own Razorpay account. Turn deposits on in Booking rules once the account is connected."
      >
        <PaymentAccountForm
          account={account}
          canManage={canManage}
          onConnect={connectPaymentAccountAction}
          onDisconnect={disconnectPaymentAccountAction}
        />
      </SectionCard>
    </div>
  );
}

export default function Page() {
  return (
    <PageContainer>
      <PageHeader title="Online payments" />
      <Suspense fallback={<CardSkeleton />}>
        <PaymentsSettingsPage />
      </Suspense>
    </PageContainer>
  );
}
