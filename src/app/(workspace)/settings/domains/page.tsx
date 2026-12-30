import type { Metadata } from "next";
import { Globe } from "lucide-react";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { UpgradeYourPlan } from "@/components/shared/upgrade-link";
import { publicEnv } from "@/lib/env/public";
import { AppError } from "@/lib/errors";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { listCustomDomains, requireAccess } from "@/modules/tenants/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { AddDomainForm, DomainList } from "./domain-manager";

export const metadata: Metadata = { title: "Domains" };

async function DomainsPage() {
  const ctx = await requireWorkspacePage("/settings/domains");
  try {
    requireAccess(ctx, { module: "business_admin", permission: "business_admin.settings.view" });
  } catch (error) {
    if (error instanceof AppError) {
      return (
        <p role="alert" className="text-sm text-muted-foreground">
          You don&apos;t have access to the domain settings.
        </p>
      );
    }
    throw error;
  }
  const [{ domains, limit }, timeZone] = await Promise.all([
    listCustomDomains(ctx.client, ctx.tenant.id),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const address = `${ctx.tenant.slug}.${publicEnv.NEXT_PUBLIC_PLATFORM_DOMAIN}`;
  const active = ctx.tenant.status === "active";
  const canManage = ctx.permissions.has("business_admin.settings.manage") && active;
  const canSeePlan = ctx.permissions.has("business_admin.subscription.view");
  const primary = domains.find((d) => d.isPrimary) ?? null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {!canManage && (
        <p className="rounded-xl border bg-card p-3 text-sm text-muted-foreground">
          {active
            ? "You can view the domains. Ask an owner or admin to change them."
            : "This business is not active, so its domains cannot be changed."}
        </p>
      )}
      <SectionCard
        title="Your MakerZone address"
        description="Always works, and is free. Share it until your own domain is ready."
      >
        <p className="flex items-center gap-3 rounded-lg border p-4">
          <Globe aria-hidden className="size-5 text-muted-foreground" />
          <span className="font-mono text-sm break-all" data-testid="free-address">
            {address}
          </span>
          {!primary && <span className="ml-auto text-xs text-muted-foreground">Main address</span>}
        </p>
      </SectionCard>
      <SectionCard
        title="Your own domains"
        description={
          limit === 0
            ? "Use your own domain, such as book.yourbusiness.com, for your booking page and store."
            : `Use your own domain, such as book.yourbusiness.com, for your booking page and store. Your plan allows ${limit} ${limit === 1 ? "domain" : "domains"}.`
        }
        className="flex flex-col gap-6"
      >
        {limit === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="domains-not-in-plan">
            Your plan doesn&apos;t include your own domain.{" "}
            <UpgradeYourPlan canSeePlan={canSeePlan} /> to use one.
          </p>
        ) : (
          canManage && (
            <AddDomainForm
              full={domains.length >= limit}
              limit={limit}
              platformDomain={publicEnv.NEXT_PUBLIC_PLATFORM_DOMAIN}
            />
          )
        )}
        <DomainList
          domains={domains}
          freeAddress={address}
          canManage={canManage}
          timeZone={timeZone}
        />
      </SectionCard>
    </div>
  );
}

export default function Page() {
  return (
    <PageContainer>
      <PageHeader title="Domains" help="settings.domains" />
      <Suspense fallback={<CardSkeleton />}>
        <DomainsPage />
      </Suspense>
    </PageContainer>
  );
}
