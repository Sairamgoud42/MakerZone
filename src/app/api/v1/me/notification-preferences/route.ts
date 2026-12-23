// /api/v1/me/notification-preferences (§8.F, Task 10.2): what you get from
// the active business, for the events you may turn off. Account, billing and
// plan-limit messages always come.
//   GET    { data: [{ eventKey, label, description, channels: [{ channel, enabled }] }] }
//   PATCH  { eventKey, channel, enabled }: one event on one of its channels;
//          { data } as for GET
import { parseJson, route } from "@/lib/http";
import { notificationPreferenceInputSchema } from "@/modules/notifications";
import {
  listMyNotificationPreferences,
  setMyNotificationPreference,
} from "@/modules/notifications/server";
import { getRequestContext } from "@/modules/tenants/server";

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    return { data: await listMyNotificationPreferences(ctx.client, ctx.tenant.id, ctx.userId) };
  },
  { name: "/api/v1/me/notification-preferences" },
);

export const PATCH = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    const input = await parseJson(request, notificationPreferenceInputSchema);
    return {
      data: await setMyNotificationPreference(ctx.client, ctx.tenant.id, ctx.userId, input),
    };
  },
  { name: "/api/v1/me/notification-preferences" },
);
