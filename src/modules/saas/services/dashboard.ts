/**
 * Super Admin dashboard numbers (FR-SA-01), from admin_dashboard() in one call.
 * revenue is null for Support Admins (revenue analytics are Super Admins', §15.3).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

const count = z.number().int().nonnegative();
// numeric arrives as a JSON number; keep it a number in rupees.
const money = z.coerce.number();

const dashboardSchema = z
  .object({
    generated_at: z.string(),
    businesses: z.object({ total: count, active: count, suspended: count, closed: count }),
    subscriptions: z.object({
      trialing: count,
      active: count,
      past_due: count,
      grace: count,
      read_only: count,
      suspended: count,
      trials_ending_7d: count,
    }),
    revenue: z.object({ currency: z.string(), mrr: money, arr: money, paying: count }).nullable(),
    growth: z.object({
      signups_7d: count,
      signups_30d: count,
      churned_30d: count,
      signups_daily: z.array(z.object({ date: z.string(), count })),
    }),
    billing: z.object({
      failed_payments_30d: count.nullable(),
      open_tickets: count.nullable(),
    }),
    health: z.object({
      notifications_overdue: count,
      notifications_dead_24h: count,
      outbox_pending: count,
      outbox_dead: count,
    }),
    recent_businesses: z.array(
      z.object({
        id: z.string(),
        slug: z.string(),
        display_name: z.string(),
        business_type: z.string(),
        status: z.string(),
        created_at: z.string(),
        plan_key: z.string().nullable(),
        subscription_status: z.string().nullable(),
      }),
    ),
  })
  .transform((d) => ({
    generatedAt: d.generated_at,
    businesses: d.businesses,
    subscriptions: {
      trialing: d.subscriptions.trialing,
      active: d.subscriptions.active,
      pastDue: d.subscriptions.past_due,
      grace: d.subscriptions.grace,
      readOnly: d.subscriptions.read_only,
      suspended: d.subscriptions.suspended,
      trialsEnding7d: d.subscriptions.trials_ending_7d,
    },
    revenue: d.revenue,
    growth: {
      signups7d: d.growth.signups_7d,
      signups30d: d.growth.signups_30d,
      churned30d: d.growth.churned_30d,
      signupsDaily: d.growth.signups_daily,
    },
    billing: {
      failedPayments30d: d.billing.failed_payments_30d,
      openTickets: d.billing.open_tickets,
    },
    health: {
      notificationsOverdue: d.health.notifications_overdue,
      notificationsDead24h: d.health.notifications_dead_24h,
      outboxPending: d.health.outbox_pending,
      outboxDead: d.health.outbox_dead,
    },
    recentBusinesses: d.recent_businesses.map((b) => ({
      id: b.id,
      slug: b.slug,
      displayName: b.display_name,
      businessType: b.business_type,
      status: b.status,
      createdAt: b.created_at,
      planKey: b.plan_key,
      subscriptionStatus: b.subscription_status,
    })),
  }));

export type AdminDashboard = z.infer<typeof dashboardSchema>;

export async function getAdminDashboard(client: SupabaseClient<Database>): Promise<AdminDashboard> {
  const { data, error } = await client.rpc("admin_dashboard");
  if (error) throw toAppErrorFromDatabase(error);
  const parsed = dashboardSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("admin_dashboard returned an unexpected shape"),
    });
  }
  return parsed.data;
}
