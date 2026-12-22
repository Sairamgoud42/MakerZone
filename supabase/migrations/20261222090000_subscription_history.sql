-- Phase 9 · Task 9.8: the subscription history (§8.B "subscription history").
--
--   subscription_history(tenant, before, limit)
--       Everything that happened to the business's subscriptions, newest first:
--       every event (subscription_events: the status, plan and cancellation
--       changes, MakerZone's changes, payments), the refunds of upgrade credits,
--       and plan changes authorised to start later. Grouped by the moment they
--       happened (one transaction), with plan names, who made the change, and
--       the GST invoice or credit note. A page of moments at a time: pass the
--       previous page's next_before for the next one.
--
-- Plans, modules and people's names are not exposed through the API, so this
-- is a security definer function checking business_admin.subscription.view.
-- Who made a change: "member" (a member of the business, by name), "makerzone"
-- (a change made from the Super Admin console, or by anyone else) or
-- "automatic" (webhooks and scheduled jobs). Super Admin reasons stay internal.
--
-- Error codes: 28000 not signed in · 42501 not allowed · 22023 invalid limit

create or replace function public.subscription_history(
  p_tenant_id uuid, p_before timestamptz default null, p_limit integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user    uuid := (select auth.uid());
  v_limit   integer := coalesce(p_limit, 30);
  v_moments timestamptz[];
  v_next    timestamptz;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if not exists (
    select 1 from app_private.user_permission_keys(v_user, p_tenant_id) k
    where k = 'business_admin.subscription.view'
  ) then
    raise exception 'you cannot see the subscription of this business' using errcode = '42501';
  end if;
  if v_limit < 1 or v_limit > 100 then
    raise exception 'limit must be between 1 and 100' using errcode = '22023';
  end if;

  -- The moments of this page, and one more to know whether another page follows.
  select coalesce(array_agg(m.at order by m.at desc), '{}') into v_moments
  from (
    select x.at from (
      (select se.created_at as at from public.subscription_events se
       where se.tenant_id = p_tenant_id and (p_before is null or se.created_at < p_before)
       order by se.created_at desc limit v_limit + 1)
      union
      (select sr.created_at from public.subscription_refunds sr
       where sr.tenant_id = p_tenant_id and (p_before is null or sr.created_at < p_before)
       order by sr.created_at desc limit v_limit + 1)
      union
      (select sc.authorized_at from public.subscription_changes sc
       where sc.tenant_id = p_tenant_id and sc.kind = 'scheduled' and sc.authorized_at is not null
         and (p_before is null or sc.authorized_at < p_before)
       order by sc.authorized_at desc limit v_limit + 1)
    ) x
    order by x.at desc
    limit v_limit + 1
  ) m;

  if cardinality(v_moments) > v_limit then
    v_moments := v_moments[1:v_limit];
    v_next := v_moments[v_limit];
  end if;

  return jsonb_build_object(
    'timezone', coalesce((select ts.timezone from public.tenant_settings ts
                          where ts.tenant_id = p_tenant_id), 'Asia/Kolkata'),
    'next_before', v_next,
    'moments', coalesce((
      select jsonb_agg(jsonb_build_object('at', mo.at, 'actor', a.actor, 'entries', e.entries)
                       order by mo.at desc)
      from unnest(v_moments) as mo(at)
      -- Who: one transaction, one person (or none).
      cross join lateral (
        select case
                 when w.by_makerzone then jsonb_build_object('kind', 'makerzone')
                 when w.actor_id is null then jsonb_build_object('kind', 'automatic')
                 when not exists (select 1 from public.tenant_users tu
                                  where tu.tenant_id = p_tenant_id and tu.user_id = w.actor_id)
                   then jsonb_build_object('kind', 'makerzone')
                 else jsonb_build_object(
                   'kind', 'member',
                   'name', (select nullif(btrim(p.full_name), '') from public.profiles p
                            where p.user_id = w.actor_id),
                   'is_you', w.actor_id = v_user)
               end as actor
        from (
          select (array_agg(c.actor_id) filter (where c.actor_id is not null))[1] as actor_id,
                 coalesce(bool_or(c.by_makerzone), false) as by_makerzone
          from (
            select se.actor_id,
                   se.event_type in ('plan_assigned', 'trial_extended', 'comped',
                                     'addon_added', 'addon_removed') as by_makerzone
            from public.subscription_events se
            where se.tenant_id = p_tenant_id and se.created_at = mo.at
            union all
            select sc.created_by, false
            from public.subscription_changes sc
            where sc.tenant_id = p_tenant_id and sc.kind = 'scheduled' and sc.authorized_at = mo.at
          ) c
        ) w
      ) a
      -- What: the changes and payments first, then what they changed, then refunds.
      cross join lateral (
        select jsonb_agg(r.entry order by r.rank, r.type, r.id) as entries
        from (
          select case
                   when se.event_type in ('payment_received', 'plan_assigned', 'trial_extended', 'comped',
                                          'addon_added', 'addon_removed') then 0
                   when se.event_type = 'created' then 1
                   when se.event_type in ('plan_changed', 'status_changed') then 2
                   else 3
                 end as rank,
                 se.event_type as type, se.id,
                 jsonb_build_object(
                   'type', se.event_type,
                   'from_status', se.from_status,
                   'to_status', se.to_status,
                   'plan', coalesce(pl.name, pk.name),
                   'previous_plan', case when prev.id is distinct from pl.id then prev.name end,
                   'billing_cycle', se.payload ->> 'billing_cycle',
                   'amount', case when se.event_type = 'payment_received'
                                  then (se.payload ->> 'amount')::numeric end,
                   'currency', case when se.event_type = 'payment_received'
                                    then coalesce(sp.currency, 'INR') end,
                   'method', sp.method,
                   'renewal', case when se.event_type = 'payment_received'
                                   then se.payload ->> 'kind' = 'renewed' end,
                   'until', case se.event_type
                              when 'payment_received' then se.payload ->> 'period_end'
                              when 'plan_assigned' then se.payload ->> 'period_end'
                              when 'trial_extended' then se.payload ->> 'after'
                              when 'comped' then se.payload ->> 'after'
                            end,
                   'module', case when se.event_type in ('addon_added', 'addon_removed')
                                  then coalesce(md.name, se.payload ->> 'module') end,
                   'status', null,
                   'document', case when inv.id is not null
                                    then jsonb_build_object('id', inv.id, 'number', inv.number) end
                 ) as entry
          from public.subscription_events se
          left join platform.plans pl on pl.id = (se.payload ->> 'plan_id')::uuid
          left join platform.plans prev on prev.id = (se.payload ->> 'previous_plan_id')::uuid
          left join platform.plans pk on pk.key = se.payload ->> 'plan_key'
          left join platform.modules md on md.key = se.payload ->> 'module'
          left join public.subscription_payments sp
            on se.event_type = 'payment_received' and sp.tenant_id = se.tenant_id
           and sp.provider = se.payload ->> 'provider' and sp.provider_payment_id = se.payload ->> 'payment_id'
          left join public.subscription_invoices inv
            on inv.tenant_id = sp.tenant_id and inv.payment_id = sp.id and inv.kind = 'invoice'
          where se.tenant_id = p_tenant_id and se.created_at = mo.at

          union all
          -- A plan change the owner authorised, starting when the period paid for ends.
          select 0, 'change_scheduled', sc.id,
                 jsonb_build_object(
                   'type', 'change_scheduled', 'from_status', null, 'to_status', null,
                   'plan', pl.name, 'previous_plan', null, 'billing_cycle', sc.billing_cycle,
                   'amount', sc.total, 'currency', sc.currency, 'method', null, 'renewal', null,
                   'until', sc.starts_at, 'module', null, 'status', sc.status, 'document', null)
          from public.subscription_changes sc
          join platform.plans pl on pl.id = sc.plan_id
          where sc.tenant_id = p_tenant_id and sc.kind = 'scheduled' and sc.authorized_at = mo.at

          union all
          -- The unused part of a plan upgraded from, refunded.
          select 4, 'refund', sr.id,
                 jsonb_build_object(
                   'type', 'refund', 'from_status', null, 'to_status', null,
                   'plan', null, 'previous_plan', null, 'billing_cycle', null,
                   'amount', sr.amount, 'currency', sr.currency, 'method', null, 'renewal', null,
                   'until', null, 'module', null, 'status', sr.status,
                   'document', case when cn.id is not null
                                    then jsonb_build_object('id', cn.id, 'number', cn.number) end)
          from public.subscription_refunds sr
          left join public.subscription_invoices cn
            on cn.tenant_id = sr.tenant_id and cn.refund_id = sr.id and cn.kind = 'credit_note'
          where sr.tenant_id = p_tenant_id and sr.created_at = mo.at
        ) r
      ) e), '[]'::jsonb)
  );
end;
$$;

comment on function public.subscription_history(uuid, timestamptz, integer) is
  'The subscription history of a business, newest first, grouped by moment (business_admin.subscription.view).';

revoke all on function public.subscription_history(uuid, timestamptz, integer) from public, anon;
grant execute on function public.subscription_history(uuid, timestamptz, integer) to authenticated;
