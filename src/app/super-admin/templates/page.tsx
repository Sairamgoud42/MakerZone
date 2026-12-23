import type { Metadata } from "next";
import { Suspense } from "react";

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
    <div className="flex flex-col gap-6">
      {events.map((event) => (
        <section key={event} className="flex flex-col gap-3">
          <h2 className="font-mono text-sm font-semibold">{event}</h2>
          {templates
            .filter((t) => t.eventKey === event)
            .map((t) => (
              <article key={t.id} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
                <div>
                  <h3 className="font-heading text-base font-semibold">
                    {CHANNEL_LABELS[t.channel as NotificationChannel]} · {t.locale}
                    {!t.isActive && " · off"}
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
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-6 py-10">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Templates</h1>
        <p className="text-sm text-muted-foreground">
          The platform&apos;s notification texts, per event, channel and language. Businesses can
          use their own text for the emails their customers get. SMS and WhatsApp send only once
          registered with MSG91 or Meta. Every change needs a reason and goes into the audit log.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Templates />
      </Suspense>
    </div>
  );
}
