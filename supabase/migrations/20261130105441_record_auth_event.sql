-- Phase 3 · Task 3.2: auth event logging (§8.C login/logout/failed logins).
--
-- audit.auth_events has no insert grants. The server writes events through
-- this function with the service_role key (src/lib/supabase/admin.ts), passing
-- the IP, user agent and request id it observed. Browsers cannot call it, so
-- they cannot forge events or flood the log (e.g. fake failed logins).
create or replace function public.record_auth_event(
  p_event      text,
  p_user_id    uuid default null,
  p_email      text default null,
  p_tenant_id  uuid default null,
  p_ip         inet default null,
  p_user_agent text default null,
  p_request_id text default null
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into audit.auth_events (user_id, email, tenant_id, event, ip, user_agent, request_id)
  values (
    p_user_id,
    nullif(lower(btrim(p_email)), '')::extensions.citext,
    p_tenant_id,
    p_event,
    p_ip,
    left(p_user_agent, 512),
    left(p_request_id, 128)
  )
  returning id
$$;

comment on function public.record_auth_event(text, uuid, text, uuid, inet, text, text) is
  'Writes one audit.auth_events row. Server only: executable by service_role.';

revoke all on function public.record_auth_event(text, uuid, text, uuid, inet, text, text)
  from public, anon, authenticated;
grant execute on function public.record_auth_event(text, uuid, text, uuid, inet, text, text)
  to service_role;
