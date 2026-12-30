// Birthday, anniversary and re-visit messages (FR-CRM-08, Task 11.10): which
// go to customers and when, and the birthdays and anniversaries coming up.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { UPCOMING_DAYS_DEFAULT, hourLabel, type CustomerReminderSettings } from "@/modules/crm";
import { getCustomerReminderSettings, listUpcomingCustomerDates } from "@/modules/crm/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { ReminderSettingsForm } from "./reminder-settings-form";
import { UpcomingDates } from "./upcoming-dates";

export const metadata: Metadata = { title: "Birthdays and reminders" };

function summary(settings: CustomerReminderSettings): string {
  const on = [
    settings.birthday && "birthday greetings",
    settings.anniversary && "anniversary greetings",
    settings.revisit && `re-visit reminders ${settings.revisitAfterDays} days after a visit`,
  ].filter(Boolean);
  if (on.length === 0) return "No birthday, anniversary or re-visit messages are sent.";
  const list = on.length === 1 ? on[0] : `${on.slice(0, -1).join(", ")} and ${on.at(-1)}`;
  return `Customers get ${list}, from ${hourLabel(settings.sendHour)}.`;
}

async function RemindersOverview() {
  const ctx = await requireWorkspacePage("/customers/reminders");
  if (
    !ctx.enabledModules.has("crm") ||
    !ctx.permissions.has("crm.note.view") ||
    !ctx.permissions.has("core.customer.view")
  ) {
    notFound();
  }
  const [settings, upcoming, timeZone] = await Promise.all([
    getCustomerReminderSettings(ctx.client, ctx.tenant.id),
    listUpcomingCustomerDates(ctx.client, ctx.tenant.id, UPCOMING_DAYS_DEFAULT),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const canChange = ctx.tenant.status === "active" && ctx.permissions.has("crm.note.update");
  // en-CA formats as YYYY-MM-DD.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());

  return (
    <>
      <SectionCard title="Messages to customers">
        {canChange ? (
          <ReminderSettingsForm initial={settings} />
        ) : (
          <p className="text-sm text-muted-foreground">{summary(settings)}</p>
        )}
        {ctx.permissions.has("notifications.template.view") && (
          <p className="mt-3 text-sm text-muted-foreground">
            Change what the emails say in{" "}
            <Link href="/settings/notifications" className="underline">
              notification settings
            </Link>
            .
          </p>
        )}
      </SectionCard>
      <SectionCard title="Coming up">
        <UpcomingDates items={upcoming} today={today} />
      </SectionCard>
    </>
  );
}

export default function RemindersPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Birthdays and reminders"
        description="Greetings on customers' birthdays and anniversaries, and a reminder to those who haven't been back."
        breadcrumbs={[{ label: "Customers", href: "/customers" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <RemindersOverview />
      </Suspense>
    </PageContainer>
  );
}
