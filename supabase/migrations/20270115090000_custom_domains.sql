-- Phase 12 · Task 12.4: custom domains (§18.2).
--
-- A business adds its own domain (book.glow.in) for its public site. The
-- lifecycle, driven by the domain job (/api/internal/domains/check):
--
--   pending_verification  the owner adds TXT _makerzone-verify.<domain> = token
--   verified              the TXT record was found: attach it to the hosting project
--   ssl_pending           attached: waiting for DNS to point at us and the certificate
--   active                served (public_site_by_hostname); re-checked every 6 hours
--   inactive              failed its re-checks for about a day: not served, still checked
--   removing              taken off the hosting project (subdomain takeover)
--   removed               gone; the hostname can be claimed again
--
-- Only a verified domain holds its hostname: anyone may add a domain, but only
-- the one who controls its DNS can verify it, so nobody can squat a hostname.
-- The job runs with the service role: claim_domain_checks / record_domain_check.

-- ── tenant_domains: what the checks found ─────────────────────────────────
alter table public.tenant_domains
  -- What to set at the DNS provider to point the domain at us (from the hosting
  -- provider): { "a": ["…"], "cname": "…" }.
  add column dns_records jsonb,
  -- Extra records the hosting provider asks for (a domain used elsewhere before):
  -- [{ "type", "domain", "value" }].
  add column provider_verification jsonb,
  -- The last check's problem, in plain words.
  add column last_error text,
  -- Re-checks of an active domain failed in a row, and since when.
  add column failed_checks integer not null default 0,
  add column failing_since timestamptz,
  -- When the job looks at it next; null: not scheduled (the owner can ask).
  add column next_check_at timestamptz,
  add column activated_at timestamptz,
  add constraint tenant_domains_dns_records_object check (dns_records is null or jsonb_typeof(dns_records) = 'object'),
  add constraint tenant_domains_provider_verification_array
    check (provider_verification is null or jsonb_typeof(provider_verification) = 'array'),
  add constraint tenant_domains_last_error_length check (char_length(last_error) <= 500),
  add constraint tenant_domains_failed_checks_range check (failed_checks between 0 and 1000);

-- A hostname is held by its verified domain only; a business adds it once.
drop index public.tenant_domains_hostname_idx;
create unique index tenant_domains_hostname_idx
  on public.tenant_domains (hostname) where status not in ('pending_verification', 'removed');
create unique index tenant_domains_tenant_hostname_idx
  on public.tenant_domains (tenant_id, hostname) where status <> 'removed';
-- The job's queue.
create index tenant_domains_next_check_idx
  on public.tenant_domains (next_check_at) where status <> 'removed' and next_check_at is not null;

comment on column public.tenant_domains.next_check_at is
  'When the domain job checks it next (Task 12.4); null: not scheduled.';

-- ── Usage: custom domains count towards the plan ───────────────────────────
-- As in 20261204110000_usage_counters, with custom_domains.
create or replace function app_private.current_usage(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with month as (
    select to_char(now() at time zone coalesce(
      (select s.timezone from public.tenant_settings s where s.tenant_id = p_tenant_id), 'Asia/Kolkata'),
      'YYYY-MM') as period
  )
  select coalesce(jsonb_object_agg(m.key, u.used), '{}'::jsonb)
  from platform.usage_metrics m
  cross join month
  cross join lateral (
    select case m.key
      when 'users' then (select count(*) from public.tenant_users tu
                         where tu.tenant_id = p_tenant_id and tu.status = 'active')
      when 'branches' then (select count(*) from public.tenant_branches b
                            where b.tenant_id = p_tenant_id and b.is_active)
      when 'active_modules' then (select count(*) from public.tenant_modules tm
                                  where tm.tenant_id = p_tenant_id and tm.is_enabled)
      when 'customers' then (select count(*) from public.customers c
                             where c.tenant_id = p_tenant_id and c.deleted_at is null)
      when 'storage_bytes' then (select coalesce(sum(f.size_bytes), 0) from public.files f
                                 where f.tenant_id = p_tenant_id and f.deleted_at is null)
      when 'custom_domains' then (select count(*) from public.tenant_domains d
                                  where d.tenant_id = p_tenant_id and d.type = 'custom'
                                    and d.status <> 'removed')
      else (select uc.used from public.usage_counters uc
            where uc.tenant_id = p_tenant_id and uc.metric_key = m.key
              and uc.period = case when m.type = 'period' then month.period else 'all' end)
    end as used
  ) u
  where u.used is not null
$$;

-- As in 20261221090000_usage_alerts: custom domains are added one at a time
-- and refused at the limit, like users and branches, so no alert.
create or replace function app_private.usage_levels_reached(p_tenant_id uuid)
returns table (metric_key text, level text, period text, used bigint, threshold bigint, hard bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with usage as (
    select u.key as metric_key, u.value::bigint as used
    from jsonb_each_text(app_private.current_usage(p_tenant_id)) u
  ),
  limits as (
    select lim.key as metric_key,
           min((lim.value ->> 'soft')::bigint) as soft,
           min((lim.value ->> 'hard')::bigint) as hard
    from public.tenant_entitlements e
    cross join lateral jsonb_each(e.limits) lim
    where e.tenant_id = p_tenant_id
    group by lim.key
  )
  select l.metric_key, lv.level,
         case when um.type = 'period' then app_private.usage_period(p_tenant_id) else 'all' end,
         u.used, lv.threshold, l.hard
  from limits l
  join usage u on u.metric_key = l.metric_key
  join platform.usage_metrics um on um.key = l.metric_key
  cross join lateral (values ('warning', l.soft), ('at_limit', l.hard)) lv (level, threshold)
  where l.metric_key not in ('users', 'branches', 'active_modules', 'custom_domains')
    and lv.threshold > 0
    and u.used >= lv.threshold
$$;

-- Starting limits (Super Admin changes them under Plans): none on Starter, 1 on
-- Growth, 3 on Professional; Enterprise unlimited (still at most 10, below).
insert into platform.plan_limits (plan_id, metric_key, soft_limit, hard_limit)
select p.id, 'custom_domains', v.hard_limit, v.hard_limit
from (values ('starter', 0::bigint), ('growth', 1), ('professional', 3)) as v (plan_key, hard_limit)
join platform.plans p on p.key = v.plan_key
on conflict do nothing;

select app_private.recompute_entitlements_for_plan(p.id)
from platform.plans p
where p.key in ('starter', 'growth', 'professional');

-- ── Helpers ────────────────────────────────────────────────────────────────
-- Whatever the plan, a business has at most this many domains.
create or replace function app_private.custom_domain_cap()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 10
$$;

-- The plan's limit, within the cap.
create or replace function app_private.custom_domain_limit(p_tenant_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select least(app_private.custom_domain_cap(), coalesce((
    select min((te.limits -> 'custom_domains' ->> 'hard')::bigint)
    from public.tenant_entitlements te
    where te.tenant_id = p_tenant_id and te.limits -> 'custom_domains' ->> 'hard' is not null
  ), app_private.custom_domain_cap()))::integer
$$;

-- A domain as typed, checked: lowercase ASCII (the app converts international
-- names to punycode), labels of 1–63 characters, at least two, not an IP.
create or replace function app_private.custom_hostname(p_hostname text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_host text := regexp_replace(lower(btrim(coalesce(p_hostname, ''))), '\.$', '');
begin
  if v_host = '' then
    raise exception 'hostname: enter a domain, such as book.yourbusiness.com' using errcode = '22023';
  end if;
  if char_length(v_host) > 253
     or v_host !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$' then
    raise exception 'hostname: enter a domain, such as book.yourbusiness.com' using errcode = '22023';
  end if;
  return v_host;
end;
$$;

-- When the job looks at a domain next. p_since: when it entered its state.
create or replace function app_private.domain_next_check(p_status text, p_since timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select case p_status
    when 'pending_verification' then
      case when now() - p_since < interval '1 hour' then now() + interval '5 minutes'
           when now() - p_since < interval '1 day' then now() + interval '30 minutes'
           when now() - p_since < interval '14 days' then now() + interval '6 hours'
      end
    when 'verified' then now() + interval '10 minutes'
    when 'ssl_pending' then
      case when now() - p_since < interval '1 hour' then now() + interval '5 minutes'
           when now() - p_since < interval '7 days' then now() + interval '1 hour'
           else now() + interval '6 hours'
      end
    when 'active' then now() + interval '6 hours'
    when 'inactive' then now() + interval '1 day'
    when 'removing' then now() + interval '10 minutes'
  end
$$;

-- What the business sees of a domain.
create or replace function app_private.custom_domain_item(p_domain public.tenant_domains)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_domain.id,
    'hostname', p_domain.hostname::text,
    'status', p_domain.status,
    'ssl_status', p_domain.ssl_status,
    'is_primary', p_domain.is_primary,
    'verification', jsonb_build_object('name', '_makerzone-verify.' || p_domain.hostname::text,
                                       'value', p_domain.verification_token),
    'dns_records', p_domain.dns_records,
    'provider_verification', coalesce(p_domain.provider_verification, '[]'::jsonb),
    'last_error', p_domain.last_error,
    'failed_checks', p_domain.failed_checks,
    'last_checked_at', p_domain.last_checked_at,
    'next_check_at', p_domain.next_check_at,
    'verified_at', p_domain.verified_at,
    'activated_at', p_domain.activated_at,
    'created_at', p_domain.created_at
  )
$$;

-- Tells the owners, by email and in the app, once per p_dedupe.
create or replace function app_private.notify_domain_owners(
  p_domain public.tenant_domains, p_event_key text, p_dedupe text, p_extra jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner   uuid;
  v_channel text;
  v_key     text;
begin
  for v_owner in
    select tu.user_id from public.tenant_users tu
    where tu.tenant_id = p_domain.tenant_id and tu.is_owner and tu.status = 'active'
  loop
    foreach v_channel in array array['in_app', 'email'] loop
      v_key := p_dedupe || ':' || v_channel || ':' || v_owner;
      continue when exists (select 1 from public.notifications n where n.dedupe_key = v_key);
      perform app_private.enqueue_notification(p_domain.tenant_id, p_event_key, v_channel, v_owner, null,
        jsonb_build_object('hostname', p_domain.hostname::text, 'error', coalesce(p_domain.last_error, ''),
                           'link', '/settings/domains') || coalesce(p_extra, '{}'::jsonb),
        p_dedupe_key => v_key);
    end loop;
  end loop;
end;
$$;

-- Removes a domain: straight to removed if it was never attached, else to
-- removing (the job takes it off the hosting provider, then marks it removed).
create or replace function app_private.remove_domain(p_domain public.tenant_domains)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_domain.status = 'pending_verification' then
    update public.tenant_domains
    set status = 'removed', removed_at = now(), is_primary = false, next_check_at = null
    where id = p_domain.id;
    return 'removed';
  end if;
  update public.tenant_domains
  set status = 'removing', is_primary = false, next_check_at = now(), last_error = null
  where id = p_domain.id;
  return 'removing';
end;
$$;

revoke all on function app_private.custom_domain_cap() from public;
revoke all on function app_private.custom_domain_limit(uuid) from public;
revoke all on function app_private.custom_hostname(text) from public;
revoke all on function app_private.domain_next_check(text, timestamptz) from public;
revoke all on function app_private.custom_domain_item(public.tenant_domains) from public;
revoke all on function app_private.notify_domain_owners(public.tenant_domains, text, text, jsonb) from public;
revoke all on function app_private.remove_domain(public.tenant_domains) from public;

-- ── For the business ───────────────────────────────────────────────────────
-- { domains: [...], limit }: its domains, the main one first. settings.view.
create or replace function public.list_custom_domains(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.settings.view');
  return jsonb_build_object(
    'domains', coalesce((
      select jsonb_agg(app_private.custom_domain_item(d) order by d.is_primary desc, d.created_at, d.hostname)
      from public.tenant_domains d
      where d.tenant_id = p_tenant_id and d.type = 'custom' and d.status <> 'removed'
    ), '[]'::jsonb),
    'limit', app_private.custom_domain_limit(p_tenant_id)
  );
end;
$$;

-- Adds a domain, waiting for its TXT record. Returns the id. settings.manage.
create or replace function public.add_custom_domain(p_tenant_id uuid, p_hostname text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_host text;
  v_used bigint;
  v_id   uuid;
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.settings.manage');
  perform app_private.require_active_tenant(p_tenant_id);
  v_host := app_private.custom_hostname(p_hostname);
  perform pg_advisory_xact_lock(hashtextextended('custom_domains:' || p_tenant_id::text, 0));

  if exists (select 1 from public.tenant_domains d
             where d.tenant_id = p_tenant_id and d.hostname::text = v_host and d.status <> 'removed') then
    raise exception 'hostname: this domain is already added' using errcode = '22023';
  end if;
  if exists (select 1 from public.tenant_domains d
             where d.hostname::text = v_host and d.status not in ('pending_verification', 'removed')) then
    raise exception 'hostname: another business uses this domain' using errcode = '22023';
  end if;

  select count(*) into v_used from public.tenant_domains d
  where d.tenant_id = p_tenant_id and d.type = 'custom' and d.status <> 'removed';
  if v_used >= app_private.custom_domain_cap() then
    raise exception 'a business can have % custom domains', app_private.custom_domain_cap()
      using errcode = 'MZ016',
            detail = json_build_object('metric', 'custom_domains', 'limit', app_private.custom_domain_cap())::text;
  end if;
  perform app_private.check_gauge_limit(p_tenant_id, 'custom_domains', v_used);

  insert into public.tenant_domains (tenant_id, hostname, type, status, verification_token, next_check_at, created_by)
  values (p_tenant_id, v_host, 'custom', 'pending_verification',
          'mz-verify-' || replace(gen_random_uuid()::text, '-', ''), now(), v_user)
  returning id into v_id;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'domain.added', 'tenant_domain', v_id::text,
    jsonb_build_object('hostname', v_host));
  return v_id;
end;
$$;

-- 'removed' or 'removing'. Works whatever the business's status. settings.manage.
create or replace function public.remove_custom_domain(p_tenant_id uuid, p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_domain public.tenant_domains;
  v_status text;
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.settings.manage');
  select * into v_domain from public.tenant_domains
  where id = p_id and tenant_id = p_tenant_id and type = 'custom' and status <> 'removed'
  for update;
  if not found then
    raise exception 'domain not found' using errcode = 'P0002';
  end if;
  if v_domain.status = 'removing' then
    return 'removing';
  end if;
  v_status := app_private.remove_domain(v_domain);
  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'domain.removal_requested', 'tenant_domain',
    p_id::text, jsonb_build_object('hostname', v_domain.hostname::text, 'from', v_domain.status));
  return v_status;
end;
$$;

-- The main address: a working domain, or none (null: the MakerZone address).
-- The others send visitors there. settings.manage.
create or replace function public.set_primary_custom_domain(p_tenant_id uuid, p_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_domain public.tenant_domains;
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.settings.manage');
  perform app_private.require_active_tenant(p_tenant_id);
  perform pg_advisory_xact_lock(hashtextextended('custom_domains:' || p_tenant_id::text, 0));

  if p_id is not null then
    select * into v_domain from public.tenant_domains
    where id = p_id and tenant_id = p_tenant_id and type = 'custom' and status <> 'removed'
    for update;
    if not found then
      raise exception 'domain not found' using errcode = 'P0002';
    end if;
    if v_domain.status <> 'active' then
      raise exception 'only a working domain can be the main address' using errcode = 'MZ033';
    end if;
  end if;

  update public.tenant_domains set is_primary = false
  where tenant_id = p_tenant_id and is_primary and id is distinct from p_id;
  if p_id is not null then
    update public.tenant_domains set is_primary = true where id = p_id;
  end if;

  perform app_private.record_audit(p_tenant_id, 'user', v_user,
    case when p_id is null then 'domain.primary_cleared' else 'domain.primary_set' end, 'tenant_domain',
    coalesce(p_id::text, p_tenant_id::text), jsonb_build_object('hostname', v_domain.hostname::text));
end;
$$;

-- Asks for a check now (the app runs it at once). At most every 30 seconds.
-- settings.manage.
create or replace function public.request_custom_domain_check(p_tenant_id uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_domain public.tenant_domains;
begin
  perform app_private.require_permission(p_tenant_id, 'business_admin.settings.manage');
  select * into v_domain from public.tenant_domains
  where id = p_id and tenant_id = p_tenant_id and type = 'custom' and status <> 'removed'
  for update;
  if not found then
    raise exception 'domain not found' using errcode = 'P0002';
  end if;
  if v_domain.last_checked_at > now() - interval '30 seconds' then
    raise exception 'checked a moment ago: try again in a minute' using errcode = 'MZ034';
  end if;
  update public.tenant_domains set next_check_at = now() where id = p_id;
end;
$$;

-- ── For the domain job (service role) ──────────────────────────────────────
-- Takes the domains due (or one, p_id) for 10 minutes, so two runs at once
-- don't check the same domain: [{ id, tenant_id, hostname, status,
-- verification_token, failed_checks }].
create or replace function public.claim_domain_checks(p_limit integer default 20, p_id uuid default null)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with due as (
    select d.id from public.tenant_domains d
    where d.type = 'custom' and d.status <> 'removed'
      and case when p_id is null then d.next_check_at <= now() else d.id = p_id end
    order by d.next_check_at nulls last, d.id
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update skip locked
  ),
  claimed as (
    update public.tenant_domains d
    set next_check_at = now() + interval '10 minutes', last_checked_at = now()
    from due where d.id = due.id
    returning d.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'tenant_id', c.tenant_id, 'hostname', c.hostname::text, 'status', c.status,
    'verification_token', c.verification_token, 'failed_checks', c.failed_checks
  ) order by c.hostname), '[]'::jsonb)
  from claimed c
$$;

-- What a check found → the next state. p_result: { outcome, error?,
-- dns_records?, provider_verification? }. outcome:
--   verified   the TXT record is there          pending_verification → verified
--   attached   on the hosting provider          verified → ssl_pending
--   active     DNS, provider and HTTPS all fine ssl_pending / active / inactive → active
--   failed     something isn't right (error)    stays; an active one fails towards inactive
--   removed    off the hosting provider         removing → removed
-- An outcome that doesn't fit the state (a stale check) changes nothing.
-- Returns { status, changed }.
create or replace function public.record_domain_check(p_id uuid, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old       public.tenant_domains;
  v_new       public.tenant_domains;
  v_outcome   text;
  v_error     text;
  v_action    text;
begin
  perform app_private.reject_unknown_keys(p_result, array['outcome', 'error', 'dns_records', 'provider_verification']);
  v_outcome := p_result ->> 'outcome';
  if v_outcome is null or v_outcome not in ('verified', 'attached', 'active', 'failed', 'removed') then
    raise exception 'outcome: use verified, attached, active, failed or removed' using errcode = '22023';
  end if;
  v_error := nullif(left(btrim(coalesce(p_result ->> 'error', '')), 500), '');
  if v_outcome = 'failed' and v_error is null then
    raise exception 'error: say what failed' using errcode = '22023';
  end if;
  if jsonb_typeof(p_result -> 'dns_records') not in ('object', 'null') then
    raise exception 'dns_records: an object' using errcode = '22023';
  end if;
  if jsonb_typeof(p_result -> 'provider_verification') not in ('array', 'null') then
    raise exception 'provider_verification: a list' using errcode = '22023';
  end if;

  select * into v_old from public.tenant_domains where id = p_id and type = 'custom' for update;
  if not found or v_old.status = 'removed' then
    raise exception 'domain not found' using errcode = 'P0002';
  end if;
  v_new := v_old;
  v_new.last_checked_at := now();
  if p_result ? 'dns_records' and jsonb_typeof(p_result -> 'dns_records') = 'object' then
    v_new.dns_records := p_result -> 'dns_records';
  end if;
  if p_result ? 'provider_verification' then
    v_new.provider_verification := nullif(p_result -> 'provider_verification', 'null'::jsonb);
  end if;

  if v_outcome = 'verified' and v_old.status = 'pending_verification' then
    if exists (select 1 from public.tenant_domains o
               where o.hostname::text = v_old.hostname::text and o.id <> v_old.id
                 and o.status not in ('pending_verification', 'removed')) then
      v_new.last_error := 'Another business has verified this domain.';
      v_new.next_check_at := null;
    else
      v_new.status := 'verified';
      v_new.verified_at := now();
      v_new.last_error := null;
      v_new.next_check_at := now();
      v_action := 'domain.verified';
    end if;
  elsif v_outcome = 'attached' and v_old.status = 'verified' then
    v_new.status := 'ssl_pending';
    v_new.ssl_status := 'pending';
    v_new.last_error := null;
    v_new.next_check_at := now() + interval '1 minute';
  elsif v_outcome = 'active' and v_old.status in ('ssl_pending', 'active', 'inactive') then
    v_new.status := 'active';
    v_new.ssl_status := 'issued';
    v_new.activated_at := coalesce(v_old.activated_at, now());
    v_new.failed_checks := 0;
    v_new.failing_since := null;
    v_new.last_error := null;
    v_new.next_check_at := app_private.domain_next_check('active', now());
    if v_old.status <> 'active' then
      v_action := 'domain.activated';
    end if;
  elsif v_outcome = 'removed' and v_old.status = 'removing' then
    v_new.status := 'removed';
    v_new.removed_at := now();
    v_new.last_error := null;
    v_new.next_check_at := null;
    v_action := 'domain.removed';
  elsif v_outcome = 'failed' then
    v_new.last_error := v_error;
    if v_old.status in ('active', 'inactive') then
      v_new.failed_checks := v_old.failed_checks + 1;
      v_new.failing_since := coalesce(v_old.failing_since, now());
      if v_old.status = 'active' and v_new.failed_checks >= 4 then
        v_new.status := 'inactive';
        v_new.is_primary := false;
        v_action := 'domain.deactivated';
      end if;
    end if;
    v_new.next_check_at := app_private.domain_next_check(v_new.status,
      case v_new.status when 'pending_verification' then v_old.created_at
                        when 'ssl_pending' then coalesce(v_old.verified_at, v_old.created_at)
                        else now() end);
  else
    -- A stale check: keep what it was, and when it is due.
    update public.tenant_domains
    set last_checked_at = v_new.last_checked_at,
        next_check_at = coalesce(v_old.next_check_at, app_private.domain_next_check(v_old.status, now()))
    where id = p_id;
    return jsonb_build_object('status', v_old.status, 'changed', false);
  end if;

  update public.tenant_domains
  set status = v_new.status, ssl_status = v_new.ssl_status, is_primary = v_new.is_primary,
      verified_at = v_new.verified_at, activated_at = v_new.activated_at, removed_at = v_new.removed_at,
      last_checked_at = v_new.last_checked_at, next_check_at = v_new.next_check_at,
      last_error = v_new.last_error, failed_checks = v_new.failed_checks, failing_since = v_new.failing_since,
      dns_records = v_new.dns_records, provider_verification = v_new.provider_verification
  where id = p_id
  returning * into v_new;

  if v_action is not null then
    perform app_private.record_audit(v_new.tenant_id, 'system', null, v_action, 'tenant_domain', p_id::text,
      jsonb_build_object('hostname', v_new.hostname::text, 'from', v_old.status, 'to', v_new.status,
                         'error', v_new.last_error));
  end if;

  -- Tell the owners: working for the first time; failing (once a streak); taken out of use.
  if v_action = 'domain.activated' and v_old.activated_at is null then
    perform app_private.notify_domain_owners(v_new, 'domain.active', 'domain.active:' || p_id);
  elsif v_action = 'domain.deactivated' then
    perform app_private.notify_domain_owners(v_new, 'domain.deactivated',
      'domain.deactivated:' || p_id || ':' || extract(epoch from v_new.failing_since)::bigint);
  elsif v_outcome = 'failed' and v_old.status = 'active' and v_old.failed_checks = 0 then
    perform app_private.notify_domain_owners(v_new, 'domain.failing',
      'domain.failing:' || p_id || ':' || extract(epoch from v_new.failing_since)::bigint);
  end if;

  return jsonb_build_object('status', v_new.status, 'changed', v_new.status <> v_old.status);
end;
$$;

-- ── For platform admins (MFA) ──────────────────────────────────────────────
-- p_status: all (default, not removed), problems (inactive, failing re-checks,
-- or any with an error), or a status. p_query: part of a domain or a business.
-- { items, total, counts: { pending, waiting, active, problems } }
create or replace function public.admin_list_custom_domains(
  p_status text default null, p_query text default null, p_limit integer default 50, p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status text := coalesce(nullif(btrim(p_status), ''), 'all');
  v_query  text := nullif(btrim(coalesce(p_query, '')), '');
  v_like   text;
  v_limit  integer := greatest(1, least(coalesce(p_limit, 50), 100));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
  v_result jsonb;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  if v_status not in ('all', 'problems', 'pending_verification', 'verified', 'ssl_pending', 'active',
                      'inactive', 'removing') then
    raise exception 'status: use all, problems or a status' using errcode = '22023';
  end if;
  if v_query is not null and char_length(v_query) > 100 then
    raise exception 'q: search with up to 100 characters' using errcode = '22023';
  end if;
  v_like := '%' || replace(replace(replace(coalesce(v_query, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with domains as (
    select d as domain, d.tenant_id, d.hostname, d.status, d.failed_checks, d.last_error,
           t.display_name as business_name, t.slug::text as business_slug
    from public.tenant_domains d
    join public.tenants t on t.id = d.tenant_id
    where d.type = 'custom' and d.status <> 'removed'
  ),
  matching as (
    select * from domains d
    where (v_status = 'all'
           or (v_status = 'problems'
               and (d.status = 'inactive' or d.failed_checks > 0
                    or (d.last_error is not null and d.status <> 'pending_verification')))
           or d.status = v_status)
      and (v_query is null or d.hostname::text ilike v_like or d.business_name ilike v_like
           or d.business_slug ilike v_like)
  )
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(item order by sort_key, hostname)
      from (
        select app_private.custom_domain_item(m.domain)
               || jsonb_build_object('business', jsonb_build_object('id', m.tenant_id, 'name', m.business_name,
                                                                     'slug', m.business_slug)) as item,
               case when m.status = 'inactive' or m.failed_checks > 0 then 0 else 1 end as sort_key,
               m.hostname::text as hostname
        from matching m
        order by sort_key, m.hostname
        limit v_limit offset v_offset
      ) page
    ), '[]'::jsonb),
    'total', (select count(*) from matching),
    'counts', jsonb_build_object(
      'pending', (select count(*) from domains where status = 'pending_verification'),
      'waiting', (select count(*) from domains where status in ('verified', 'ssl_pending')),
      'active', (select count(*) from domains where status = 'active'),
      'problems', (select count(*) from domains
                   where status = 'inactive' or failed_checks > 0
                      or (last_error is not null and status <> 'pending_verification'))
    )
  ) into v_result;
  return v_result;
end;
$$;

-- Asks for a check now (the app runs it at once).
create or replace function public.admin_request_domain_check(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  update public.tenant_domains set next_check_at = now()
  where id = p_id and type = 'custom' and status <> 'removed';
  if not found then
    raise exception 'domain not found' using errcode = 'P0002';
  end if;
end;
$$;

-- Takes a domain out (abuse, a business that asked support). The owners are
-- told why. Returns 'removed' or 'removing'.
create or replace function public.admin_remove_custom_domain(p_id uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_domain public.tenant_domains;
  v_status text;
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 3 and 500 then
    raise exception 'reason: say why, in 3 to 500 characters' using errcode = '22023';
  end if;
  select * into v_domain from public.tenant_domains
  where id = p_id and type = 'custom' and status <> 'removed'
  for update;
  if not found then
    raise exception 'domain not found' using errcode = 'P0002';
  end if;
  if v_domain.status = 'removing' then
    return 'removing';
  end if;
  v_status := app_private.remove_domain(v_domain);
  perform app_private.record_audit(v_domain.tenant_id, 'platform_admin', v_admin, 'domain.removed_by_support',
    'tenant_domain', p_id::text, jsonb_build_object('hostname', v_domain.hostname::text, 'from', v_domain.status,
                                                    'reason', v_reason));
  perform app_private.notify_domain_owners(v_domain, 'domain.removed', 'domain.removed:' || p_id,
    jsonb_build_object('reason', v_reason));
  return v_status;
end;
$$;

-- ── Notifications ──────────────────────────────────────────────────────────
insert into public.notification_templates (event_key, channel, locale, subject, body) values
  ('domain.active', 'email', 'en',
   '{{hostname}} now opens your site',
   E'Your domain {{hostname}} is set up: https://{{hostname}} now opens your business''s site.\n\nTo make it your main address, so your MakerZone address sends visitors there, choose "Make main" here: {{app_url}}/settings/domains'),
  ('domain.active', 'in_app', 'en',
   '{{hostname}} is working', 'Your site now opens on {{hostname}}.'),
  ('domain.failing', 'email', 'en',
   'Check the DNS records of {{hostname}}',
   E'We checked {{hostname}} and something is wrong:\n\n{{error}}\n\nIf it isn''t fixed within a day, we''ll stop using the domain and your site stays on your MakerZone address. See the records to set: {{app_url}}/settings/domains'),
  ('domain.failing', 'in_app', 'en',
   '{{hostname}} needs attention', '{{error}}'),
  ('domain.deactivated', 'email', 'en',
   '{{hostname}} is no longer in use',
   E'{{hostname}} failed our checks for about a day, so we stopped using it:\n\n{{error}}\n\nYour site is still on your MakerZone address. Once the records are fixed, the domain comes back on its own within a day, or choose "Check now": {{app_url}}/settings/domains'),
  ('domain.deactivated', 'in_app', 'en',
   '{{hostname}} is no longer in use', '{{error}}'),
  ('domain.removed', 'email', 'en',
   'MakerZone support removed {{hostname}}',
   E'MakerZone support removed the domain {{hostname}} from your business''s site:\n\n{{reason}}\n\nYour site is still on your MakerZone address. Questions? Reply through a support ticket: {{app_url}}/support/new'),
  ('domain.removed', 'in_app', 'en',
   'Support removed {{hostname}}', '{{reason}}');

-- ── Grants ─────────────────────────────────────────────────────────────────
revoke all on function public.list_custom_domains(uuid) from public, anon;
revoke all on function public.add_custom_domain(uuid, text) from public, anon;
revoke all on function public.remove_custom_domain(uuid, uuid) from public, anon;
revoke all on function public.set_primary_custom_domain(uuid, uuid) from public, anon;
revoke all on function public.request_custom_domain_check(uuid, uuid) from public, anon;
revoke all on function public.claim_domain_checks(integer, uuid) from public, anon, authenticated;
revoke all on function public.record_domain_check(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.admin_list_custom_domains(text, text, integer, integer) from public, anon;
revoke all on function public.admin_request_domain_check(uuid) from public, anon;
revoke all on function public.admin_remove_custom_domain(uuid, text) from public, anon;
grant execute on function public.list_custom_domains(uuid) to authenticated;
grant execute on function public.add_custom_domain(uuid, text) to authenticated;
grant execute on function public.remove_custom_domain(uuid, uuid) to authenticated;
grant execute on function public.set_primary_custom_domain(uuid, uuid) to authenticated;
grant execute on function public.request_custom_domain_check(uuid, uuid) to authenticated;
grant execute on function public.claim_domain_checks(integer, uuid) to service_role;
grant execute on function public.record_domain_check(uuid, jsonb) to service_role;
grant execute on function public.admin_list_custom_domains(text, text, integer, integer) to authenticated;
grant execute on function public.admin_request_domain_check(uuid) to authenticated;
grant execute on function public.admin_remove_custom_domain(uuid, text) to authenticated;
