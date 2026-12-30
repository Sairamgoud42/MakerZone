import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import {
  getBusinessCurrency,
  listServiceCategories,
  listServices,
  listStaff,
} from "@/modules/core/server";
import { listCommissionRules } from "@/modules/salon/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { seesEveryone } from "../access";
import { RuleManager } from "./rule-manager";

export const metadata: Metadata = { title: "Commission rules" };

/** What staff earn on what they do and sell (Task 11.3). */
async function Rules() {
  const ctx = await requireWorkspacePage("/commissions/rules");
  if (!ctx.enabledModules.has("salon") || !seesEveryone(ctx)) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to commission rules.
      </p>
    );
  }
  const [rules, staff, categories, services, currency] = await Promise.all([
    listCommissionRules(ctx.client, ctx.tenant.id),
    listStaff(ctx.client, ctx.tenant.id, { includeInactive: true }),
    listServiceCategories(ctx.client, ctx.tenant.id),
    listServices(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  return (
    <RuleManager
      rules={rules}
      staff={staff.map((s) => ({ id: s.id, name: s.displayName, isActive: s.isActive }))}
      categories={categories.map((c) => ({ id: c.id, name: c.name }))}
      services={services.map((s) => ({ id: s.id, name: s.name }))}
      currency={currency}
      canManage={
        ctx.tenant.status === "active" &&
        ctx.membership.allBranches &&
        ctx.permissions.has("salon.commission.manage")
      }
    />
  );
}

export default function CommissionRulesPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Commission rules"
        description={
          <>
            One rule applies to each item on a bill: the person&apos;s own rules before
            everyone&apos;s, and within those the service&apos;s, then its category&apos;s, then all
            services. A percentage is of the price after discounts, before GST.
          </>
        }
        breadcrumbs={[{ label: "Commissions", href: "/commissions" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <Rules />
      </Suspense>
    </PageContainer>
  );
}
