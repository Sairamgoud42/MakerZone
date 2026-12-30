import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import {
  getNotificationSettings,
  listMyNotificationPreferences,
  listNotificationTemplates,
} from "@/modules/notifications/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { ChannelSettings } from "./channel-settings";
import { MyPreferences } from "./my-preferences";
import { TemplateEditor } from "./template-editor";

export const metadata: Metadata = { title: "Notifications" };

/**
 * The business's channels for customers (Task 10.2), the texts of the emails
 * they get (Task 10.3), and your own notifications (§8.F).
 */
async function Settings() {
  const ctx = await requireWorkspacePage("/settings/notifications");
  const seesChannels = ctx.permissions.has("notifications.template.view");
  const [channels, templates, preferences] = await Promise.all([
    seesChannels ? getNotificationSettings(ctx.client, ctx.tenant.id) : null,
    seesChannels ? listNotificationTemplates(ctx.client, ctx.tenant.id) : null,
    listMyNotificationPreferences(ctx.client, ctx.tenant.id, ctx.userId),
  ]);
  const active = ctx.tenant.status === "active";
  const canEdit = active && ctx.permissions.has("notifications.template.manage");
  const canEditTemplates = active && ctx.permissions.has("notifications.template.update");

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {channels && (
        <SectionCard
          title="Messages to customers"
          description={
            <>
              Appointment reminders and booking messages go on the channels turned on here: by
              email, and by one phone message, WhatsApp when the customer agreed to it and SMS
              otherwise. Customers can say no to any of them on their profile.
            </>
          }
        >
          <ChannelSettings
            tenantId={ctx.tenant.id}
            initial={channels.map(({ channel, enabled, remindersReady, available, usage }) => ({
              channel,
              enabled,
              remindersReady,
              available,
              usage,
            }))}
            canEdit={canEdit}
          />
        </SectionCard>
      )}
      {templates && templates.length > 0 && (
        <SectionCard
          title="Emails to customers"
          description={
            <>
              Write these in your own words, or keep the default text. The {"{{variables}}"} are
              filled in for each customer. SMS and WhatsApp texts are fixed: they are registered
              with the carriers and Meta.
            </>
          }
        >
          <TemplateEditor
            tenantId={ctx.tenant.id}
            businessName={ctx.tenant.displayName}
            initial={templates}
            canEdit={canEditTemplates}
          />
        </SectionCard>
      )}
      <SectionCard
        title="Your notifications"
        description={
          <>
            What you get from {ctx.tenant.displayName}. Messages about the account, its plan and
            payments due always come.
          </>
        }
      >
        <MyPreferences tenantId={ctx.tenant.id} initial={preferences} />
      </SectionCard>
    </div>
  );
}

export default function NotificationSettingsPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Notifications"
        description="How the business reaches its customers, and what you hear about."
      />
      <Suspense fallback={<CardSkeleton />}>
        <Settings />
      </Suspense>
    </PageContainer>
  );
}
