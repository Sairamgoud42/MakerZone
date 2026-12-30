import type { Metadata } from "next";
import { Suspense } from "react";

import { StatusBadge } from "@/components/shared/status-badge";
import { PageHeader } from "@/components/shared/page-header";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { CHANNEL_LABELS, type NotificationChannel } from "@/modules/notifications";
import { adminListNotificationTemplates } from "@/modules/notifications/server";

import { dateTime } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";
import { TemplateForm } from "./template-form";

export const metadata: Metadata = { title: "Templates" };

async function Templates() {
  const ctx = await requireAdminPage();
  const templates = await adminListNotificationTemplates(ctx.client);
  const editable = ctx.role === "super_admin";
  const events = [...new Set(templates.map((t) => t.eventKey))];

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      {events.map((event) => (
        <section key={event} className="flex flex-col gap-3">
          <h2 className="font-mono text-sm font-semibold">{event}</h2>
          {templates
            .filter((t) => t.eventKey === event)
            .map((t) => (
              <article
                key={t.id}
                className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs"
              >
                <div>
                  <h3 className="flex flex-wrap items-center gap-2 font-heading text-base font-semibold">
                    {CHANNEL_LABELS[t.channel as NotificationChannel]} · {t.locale}
                    {!t.isActive && <StatusBadge tone="warning">Off</StatusBadge>}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {(t.channel === "sms" || t.channel === "whatsapp") &&
                      (t.providerTemplateId
                        ? `Registered as ${t.providerTemplateId} · `
                        : "Not registered · ")}
                    {t.overrides > 0 &&
                      `${t.overrides} ${t.overrides === 1 ? "business uses its" : "businesses use their"} own text · `}
                    changed {dateTime.format(new Date(t.updatedAt))}
                    {t.updatedByEmail ? ` by ${t.updatedByEmail}` : ""}
                  </p>
                </div>
                {editable ? (
                  <TemplateForm template={t} />
                ) : (
                  <div className="flex flex-col gap-1 text-sm">
                    <p className="font-medium">{t.subject}</p>
                    <p className="whitespace-pre-line text-muted-foreground">{t.body}</p>
                  </div>
                )}
              </article>
            ))}
        </section>
      ))}
    </div>
  );
}

export default function TemplatesPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Templates"
        description={
          <>
            The platform&apos;s notification texts, per event, channel and language. Businesses can
            use their own text for the emails their customers get. SMS and WhatsApp send only once
            registered with MSG91 or Meta. Every change needs a reason and goes into the audit log.
          </>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Templates />
      </Suspense>
    </PageContainer>
  );
}
