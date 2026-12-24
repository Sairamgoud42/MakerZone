import type { Metadata } from "next";
import { Suspense } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Razorpay</h2>
        </CardTitle>
        <CardDescription>
          Customers who book online can pay a deposit, straight into your own Razorpay account. Turn
          deposits on in Booking rules once the account is connected.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <PaymentAccountForm
          account={account}
          canManage={canManage}
          onConnect={connectPaymentAccountAction}
          onDisconnect={disconnectPaymentAccountAction}
        />
      </CardContent>
    </Card>
  );
}

export default function Page() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Online payments</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <PaymentsSettingsPage />
      </Suspense>
    </div>
  );
}
