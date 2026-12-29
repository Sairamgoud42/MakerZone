/**
 * Auth event log (§8.C: login, logout, failed logins …) in audit.auth_events.
 *
 * Written with the service_role client through public.record_auth_event, the
 * only way in. A logging failure is reported but never blocks the auth flow.
 */
import "server-only";

import type { RequestMeta } from "@/lib/http/request-meta";
import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export type AuthEvent =
  | "login"
  | "login_failed"
  | "login_locked"
  | "logout"
  | "logout_all"
  | "password_reset_requested"
  | "password_changed"
  | "email_verified"
  | "mfa_verified"
  | "mfa_failed"
  | "mfa_enrolled"
  | "mfa_removed";

export interface AuthEventSubject {
  userId?: string;
  email?: string;
  tenantId?: string;
}

export async function recordAuthEvent(
  event: AuthEvent,
  subject: AuthEventSubject,
  meta: RequestMeta = {},
): Promise<void> {
  try {
    const { error } = await getSupabaseAdminClient().rpc("record_auth_event", {
      p_event: event,
      p_user_id: subject.userId,
      p_email: subject.email,
      p_tenant_id: subject.tenantId,
      p_ip: meta.ip,
      p_user_agent: meta.userAgent,
      p_request_id: meta.requestId,
    });
    if (error) logger.warn("auth event not recorded", { event, err: error });
  } catch (err) {
    logger.warn("auth event not recorded", { event, err });
  }
}
