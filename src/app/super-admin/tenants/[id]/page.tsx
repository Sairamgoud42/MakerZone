import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { isAppError } from "@/lib/errors";
import { getTenant, type TenantDetail } from "@/modules/saas/server";

import { StatusBadge } from "../../_components/status-badge";
import { date, dateTime, humanise } from "../../_lib/format";
import { requireAdminPage } from "../../_lib/require-admin";
import { StatusActions } from "./status-actions";

export const metadata: Metadata = { title: "Business" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h2 className="font-heading text-base font-semibold">{title}</h2>
      {children}
    </section>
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

function Detail({ t, canChange }: { t: TenantDetail; canChange: boolean }) {
  const current = t.subscriptions.find((s) => !["expired", "closed"].includes(s.status));
  const address = Object.values(t.tenant.address).filter(Boolean).join(", ");

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">
            {t.tenant.display_name}
          </h1>
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <StatusBadge status={t.tenant.status} />
            <span>since {dateTime.format(new Date(t.tenant.status_changed_at))}</span>
          </div>
        </div>
        {canChange && <StatusActions tenantId={t.tenant.id} status={t.tenant.status} />}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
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

        <Section title="Subscription">
          {current ? (
            <Facts
              items={[
                ["Plan", `${current.plan_name} (${current.billing_cycle})`],
                ["Status", humanise(current.status)],
                [
                  "Trial ends",
                  current.trial_ends_at ? date.format(new Date(current.trial_ends_at)) : null,
                ],
                ["Period ends", date.format(new Date(current.current_period_end))],
                ["Cancels at period end", current.cancel_at_period_end ? "Yes" : "No"],
              ]}
            />
          ) : (
            <p className="text-sm text-muted-foreground">No live subscription.</p>
          )}
          {t.subscriptions.length > 1 && (
            <p className="text-xs text-muted-foreground">
              {t.subscriptions.length - 1} earlier subscription
              {t.subscriptions.length > 2 ? "s" : ""}.
            </p>
          )}
        </Section>

        <Section title="Team and usage">
          <Facts
            items={[
              [
                "Members",
                `${t.members.active} active · ${t.members.suspended} suspended · ${t.members.pending_invitations} invited`,
              ],
              ["Branches", `${t.branches.active} active of ${t.branches.total}`],
              ...Object.entries(t.usage).map(
                ([metric, used]) =>
                  [humanise(metric), used.toLocaleString("en-IN")] as [string, ReactNode],
              ),
            ]}
          />
        </Section>

        <Section title="Modules">
          {t.modules.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {t.modules.map((m) => (
                <li key={m.module_key} className="flex justify-between gap-2">
                  <span>{humanise(m.module_key)}</span>
                  <span className="text-muted-foreground">
                    {humanise(m.source)} · {m.enabled ? "on" : "off"}
                  </span>
                </li>
              ))}
            </ul>
          )}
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

        <Section title="Recent activity">
          {t.recent_activity.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing yet.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {t.recent_activity.map((a, index) => (
                <li key={index} className="flex justify-between gap-2">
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
  try {
    tenant = await getTenant(ctx.client, id);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  return <Detail t={tenant} canChange={ctx.role === "super_admin"} />;
}

export default function BusinessPage({ params }: PageProps<"/super-admin/tenants/[id]">) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-10">
      <Link href="/tenants" className="text-sm text-muted-foreground hover:text-foreground">
        ← Businesses
      </Link>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Business params={params} />
      </Suspense>
    </div>
  );
}
