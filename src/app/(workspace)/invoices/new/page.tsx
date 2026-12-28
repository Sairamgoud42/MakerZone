import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { describeTaxRate, formatMoney, listStaffQuerySchema } from "@/modules/core";
import {
  getBusinessCurrency,
  getDiscountSettings,
  listServiceCategories,
  listServices,
  listStaff,
  listTaxRates,
} from "@/modules/core/server";
import { describeMembership } from "@/modules/salon";
import { listMemberships, listPackages } from "@/modules/salon/server";
import { listBranches } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { BillingScreen } from "./billing-screen";

export const metadata: Metadata = { title: "New bill" };

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-lg border p-6 text-sm text-muted-foreground">
      {children}
    </p>
  );
}

async function NewBill() {
  const ctx = await requireWorkspacePage("/invoices/new");
  const can = (permission: string) => ctx.permissions.has(permission);
  if (!can("core.invoice.create")) {
    return <Notice>You can&apos;t raise bills. Ask the business owner for access.</Notice>;
  }
  if (ctx.tenant.status !== "active") {
    return <Notice>This business isn&apos;t active, so bills can&apos;t be raised.</Notice>;
  }

  const seesCatalogue = can("core.service.view");
  const salon = ctx.enabledModules.has("salon");
  const [branches, services, packages, memberships, categories, staff, rates, discounts, currency] =
    await Promise.all([
      listBranches(ctx.client, ctx.tenant.id),
      seesCatalogue ? listServices(ctx.client, ctx.tenant.id) : [],
      seesCatalogue && salon ? listPackages(ctx.client, ctx.tenant.id) : [],
      seesCatalogue && salon ? listMemberships(ctx.client, ctx.tenant.id) : [],
      seesCatalogue ? listServiceCategories(ctx.client, ctx.tenant.id) : [],
      can("core.staff.view")
        ? listStaff(ctx.client, ctx.tenant.id, listStaffQuerySchema.parse({}))
        : [],
      listTaxRates(ctx.client, ctx.tenant.id),
      getDiscountSettings(ctx.client, ctx.tenant.id),
      getBusinessCurrency(ctx.client, ctx.tenant.id),
    ]);
  const billable = branches.filter(
    (b) => ctx.membership.allBranches || ctx.membership.branchIds.includes(b.id),
  );
  if (billable.length === 0) {
    return <Notice>You don&apos;t work at a branch that can bill yet.</Notice>;
  }
  const branchId =
    ctx.branchId && billable.some((b) => b.id === ctx.branchId) ? ctx.branchId : billable[0].id;

  const serviceNames = new Map(services.map((s) => [s.id, s.name]));

  return (
    <BillingScreen
      tenantId={ctx.tenant.id}
      currency={currency}
      defaultBranchId={branchId}
      branches={billable.map((b) => ({ id: b.id, name: b.name, registered: b.gstin !== null }))}
      services={services.map((s) => ({
        id: s.id,
        name: s.name,
        categoryId: s.categoryId,
        price: s.price,
        taxRateId: s.taxRateId,
        priceIncludesTax: s.priceIncludesTax,
        branches: s.branches,
      }))}
      packages={packages.map((p) => ({
        id: p.id,
        name: p.name,
        price: p.price,
        priceIncludesTax: p.priceIncludesTax,
        items: p.items,
      }))}
      // One with a removed service can't be sold.
      memberships={memberships
        .filter((m) => m.services.every((s) => serviceNames.has(s.serviceId)))
        .map((m) => ({
          id: m.id,
          name: m.name,
          price: m.price,
          summary: describeMembership(
            m,
            (id) => serviceNames.get(id) ?? "",
            (n) => formatMoney(n, currency),
          ),
          taxRateId: m.taxRateId,
          priceIncludesTax: m.priceIncludesTax,
        }))}
      categories={categories.map((c) => ({ id: c.id, name: c.name }))}
      staff={staff.map((s) => ({ id: s.id, name: s.displayName, branchIds: s.branchIds }))}
      taxRates={rates.map((r) => ({ id: r.id, label: `${r.name} · ${describeTaxRate(r)}` }))}
      approvalLimit={discounts.discountApprovalPercent}
      can={{
        approve: can("core.discount.approve"),
        takePayment: can("core.payment.create"),
        searchCustomers: can("core.customer.view"),
        addCustomers: can("core.customer.create"),
        useMemberships: salon && can("core.customer.view"),
      }}
    />
  );
}

export default function NewBillPage() {
  return (
    <div className="flex flex-col gap-4 px-4 py-6 sm:px-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">New bill</h1>
        <Link href="/invoices" className="text-sm text-muted-foreground hover:text-foreground">
          Invoices →
        </Link>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <NewBill />
      </Suspense>
    </div>
  );
}
