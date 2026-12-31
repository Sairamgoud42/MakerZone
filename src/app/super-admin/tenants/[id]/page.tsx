import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/shared/section-card";
import { PageHeader } from "@/components/shared/page-header";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { isAppError } from "@/lib/errors";
import type { AdminAccountDeletion } from "@/modules/privacy";
import { getAdminAccountDeletion } from "@/modules/privacy/server";
import {
  getEntitlements,
  getMessagingCredits,
  getSubscription,
  getTenant,
  type AdminEntitlements,
  type AdminMessagingCredits,
  type AdminSubscription,
  type TenantDetail,
} from "@/modules/saas/server";

import { TenantStatusBadge } from "../../_components/status-badge";
import { dateTime, humanise } from "../../_lib/format";
import { requireAdminPage } from "../../_lib/require-admin";
import { CreditsPanel } from "./credits-panel";
import { DeletionPanel } from "./deletion-panel";
import { StatusActions } from "./status-actions";
import { EntitlementsPanel } from "./entitlements-panel";
import { SubscriptionPanel } from "./subscription-panel";

export const metadata: Metadata = { title: "Business" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SectionCard title={title} className="flex flex-col gap-3">
      {children}
    </SectionCard>
  );
}

function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
      {items.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

function Detail({
  t,
  sub,
  entitlements,
  credits,
  deletion,
  canChange,
}: {
  t: TenantDetail;
  sub: AdminSubscription;
  entitlements: AdminEntitlements;
  credits: AdminMessagingCredits;
  deletion: AdminAccountDeletion;
  canChange: boolean;
}) {
  // A deleted business stays closed (the database refuses too).
  const status = deletion.deletion?.status;
  const deleted = status === "deleting" || status === "deleted" || status === "purged";
  const address = Object.values(t.tenant.address).filter(Boolean).join(", ");

  return (
    <>
      <PageHeader
        title={t.tenant.display_name}
        breadcrumbs={[{ label: "Businesses", href: "/tenants" }]}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <TenantStatusBadge status={t.tenant.status} />
            since {dateTime.format(new Date(t.tenant.status_changed_at))}
          </span>
        }
        actions={
          canChange && !deleted && <StatusActions tenantId={t.tenant.id} status={t.tenant.status} />
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section title="Business">
          <Facts
            items={[
              ["Legal name", t.tenant.legal_name],
              ["Address", t.tenant.slug],
              ["Type", humanise(t.tenant.business_type)],
              ["Owner", t.owner?.email],
              [
                "Owner last sign-in",
                t.owner?.last_sign_in_at
                  ? dateTime.format(new Date(t.owner.last_sign_in_at))
                  : null,
              ],
              [
                "Email / phone",
                [t.tenant.email, t.tenant.phone].filter(Boolean).join(" · ") || null,
              ],
              ["PAN", t.tenant.pan],
              ["Postal address", address || null],
              [
                "Time zone / currency",
                t.settings ? `${t.settings.timezone} · ${t.settings.currency}` : null,
              ],
              ["Signed up", dateTime.format(new Date(t.tenant.created_at))],
            ]}
          />
        </Section>

        <div className="flex flex-col gap-4">
          {" "}
          <Section title="Team">
            <Facts
              items={[
                [
                  "Members",
                  `${t.members.active} active · ${t.members.suspended} suspended · ${t.members.pending_invitations} invited`,
                ],
                ["Branches", `${t.branches.active} active of ${t.branches.total}`],
              ]}
            />
          </Section>
          <Section title="Domains">
            {t.domains.length === 0 ? (
              <p className="text-sm text-muted-foreground">Only its {t.tenant.slug} subdomain.</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {t.domains.map((d) => (
                  <li key={d.hostname}>
                    {d.hostname}{" "}
                    <span className="text-muted-foreground">
                      {humanise(d.type)} · {humanise(d.status)}
                      {d.is_primary ? " · primary" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>

        <SubscriptionPanel tenantId={t.tenant.id} data={sub} canChange={canChange} />

        <EntitlementsPanel tenantId={t.tenant.id} data={entitlements} canChange={canChange} />

        <CreditsPanel tenantId={t.tenant.id} data={credits} canChange={canChange} />

        <DeletionPanel tenantId={t.tenant.id} data={deletion} canChange={canChange} />

        <Section title="Recent activity">
          {t.recent_activity.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing yet.</p>
          ) : (
            <ul className="flex flex-col divide-y text-sm">
              {t.recent_activity.map((a, index) => (
                <li key={index} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                  <span>
                    {a.action}{" "}
                    <span className="text-muted-foreground">
                      {a.actor_email ?? humanise(a.actor_type)}
                    </span>
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {dateTime.format(new Date(a.occurred_at))}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Button asChild variant="outline" size="sm" className="self-start">
            <Link href={`/audit?business=${encodeURIComponent(t.tenant.slug)}`}>
              See the full audit log
            </Link>
          </Button>
        </Section>
      </div>
    </>
  );
}

async function Business({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAdminPage();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  let tenant: TenantDetail;
  let sub: AdminSubscription;
  let entitlements: AdminEntitlements;
  let credits: AdminMessagingCredits;
  let deletion: AdminAccountDeletion;
  try {
    [tenant, sub, entitlements, credits, deletion] = await Promise.all([
      getTenant(ctx.client, id),
      getSubscription(ctx.client, id),
      getEntitlements(ctx.client, id),
      getMessagingCredits(ctx.client, id),
      getAdminAccountDeletion(ctx.client, id),
    ]);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  return (
    <Detail
      t={tenant}
      sub={sub}
      entitlements={entitlements}
      credits={credits}
      deletion={deletion}
      canChange={ctx.role === "super_admin"}
    />
  );
}

export default function BusinessPage({ params }: PageProps<"/super-admin/tenants/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <Business params={params} />
      </Suspense>
    </PageContainer>
  );
}
