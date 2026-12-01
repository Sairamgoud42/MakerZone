// /api/v1/notifications (§19.2): the signed-in user's in-app notifications.
//   GET    newest first (?unreadOnly=true, ?limit=30) + unread count
//   PATCH  mark read: { ids: [...] } or { all: true }
import { parseJson, parseQuery, route } from "@/lib/http";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { listInAppQuerySchema, markReadSchema } from "@/modules/notifications";
import { listInAppNotifications, markInAppRead } from "@/modules/notifications/server";

export const GET = route(
  async (request) => {
    const { client } = await createAuthenticatedClient(request);
    const query = parseQuery(request, listInAppQuerySchema);
    return listInAppNotifications(client, query);
  },
  { name: "/api/v1/notifications" },
);

export const PATCH = route(
  async (request) => {
    const { client } = await createAuthenticatedClient(request);
    const input = await parseJson(request, markReadSchema);
    return { updated: await markInAppRead(client, input) };
  },
  { name: "/api/v1/notifications" },
);
