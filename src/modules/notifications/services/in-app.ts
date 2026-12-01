/** In-app notifications of the signed-in user (RLS: own rows only). */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import type { Database } from "@/types/database";

type Client = SupabaseClient<Database>;

export interface InAppNotification {
  id: string;
  tenantId: string | null;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface InAppList {
  data: InAppNotification[];
  unread: number;
}

export async function listInAppNotifications(
  client: Client,
  { limit = 30, unreadOnly = false }: { limit?: number; unreadOnly?: boolean } = {},
): Promise<InAppList> {
  let query = client
    .from("in_app_notifications")
    .select("id, tenant_id, title, body, link, read_at, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (unreadOnly) query = query.is("read_at", null);

  const [list, unread] = await Promise.all([
    query,
    client
      .from("in_app_notifications")
      .select("id", { count: "exact", head: true })
      .is("read_at", null),
  ]);
  if (list.error) throw toAppErrorFromDatabase(list.error);
  if (unread.error) throw toAppErrorFromDatabase(unread.error);

  return {
    data: list.data.map((n) => ({
      id: n.id,
      tenantId: n.tenant_id,
      title: n.title,
      body: n.body,
      link: n.link,
      readAt: n.read_at,
      createdAt: n.created_at,
    })),
    unread: unread.count ?? 0,
  };
}

/** Marks the given notifications (or all) read. Returns how many changed. */
export async function markInAppRead(
  client: Client,
  target: { ids: string[] } | { all: true },
): Promise<number> {
  let query = client
    .from("in_app_notifications")
    .update({ read_at: new Date().toISOString() })
    .is("read_at", null);
  if ("ids" in target) query = query.in("id", target.ids);
  // RLS limits the update to the caller's own rows; the filter makes that explicit.
  const { data, error } = await query.select("id");
  if (error) throw toAppErrorFromDatabase(error);
  return data.length;
}
