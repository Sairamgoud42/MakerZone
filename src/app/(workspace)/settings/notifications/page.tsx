import type { Metadata } from "next";
import { Suspense } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
    <>
      {channels && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Messages to customers</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Appointment reminders and booking messages go on the channels turned on here: by
              email, and by one phone message, WhatsApp when the customer agreed to it and SMS
              otherwise. Customers can say no to any of them on their profile.
            </p>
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
          </CardContent>
        </Card>
      )}
      {templates && templates.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Emails to customers</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Write these in your own words, or keep the default text. The {"{{variables}}"} are
              filled in for each customer. SMS and WhatsApp texts are fixed: they are registered
              with the carriers and Meta.
            </p>
            <TemplateEditor
              tenantId={ctx.tenant.id}
              businessName={ctx.tenant.displayName}
              initial={templates}
              canEdit={canEditTemplates}
            />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Your notifications</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            What you get from {ctx.tenant.displayName}. Messages about the account, its plan and
            payments due always come.
          </p>
          <MyPreferences tenantId={ctx.tenant.id} initial={preferences} />
        </CardContent>
      </Card>
    </>
  );
}

export default function NotificationSettingsPage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Notifications</h1>
        <p className="text-sm text-muted-foreground">
          How the business reaches its customers, and what you hear about.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Settings />
      </Suspense>
    </div>
  );
}
