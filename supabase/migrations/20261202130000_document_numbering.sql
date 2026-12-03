-- Phase 6 · Task 6.5: document numbering (FR-CORE-06, §8.H, D11).
--
-- GST: invoice numbers are at most 16 characters (letters, digits, / and -),
-- consecutive, and unique per GSTIN per financial year. Branches in the same
-- state share a GSTIN, so every branch numbers with its own prefix.
--
--   document_series      how a branch numbers a document type: prefix,
--                        whether the financial year is part of it
--                        ("GLW/26-27/0001"), digits, restart every year or not
--   document_sequences   (Task 2.7) the counter per branch, type and financial
--                        year, row-locked so numbers have no gaps
--
-- Every active branch gets a default series the first time numbers are needed
-- (default branch first): the business's invoice prefix ("GLW/"), then
-- "GLW2/", "GLW3/" … for the others. Prefixes never end in a digit and differ
-- between branches, so two branches can never produce the same number.
--
-- app_private.take_document_number() is what invoices (6.6) call, inside their
-- own transaction: if that rolls back, the number is not used.

create or replace function app_private.document_types()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['invoice', 'credit_note', 'receipt'] $$;

-- ── public.document_series ─────────────────────────────────────────────────
create table public.document_series (
  tenant_id    uuid not null,
  branch_id    uuid not null,
  doc_type     text not null,
  -- Literal start of every number; ends in a letter, / or - (never a digit).
  prefix       text not null,
  -- Adds the financial year after the prefix: GLW/ + 26-27/ + 0001.
  include_fy   boolean not null default true,
  -- Minimum digits (numbers grow past it).
  padding      smallint not null default 4,
  -- false: the count continues from last year (only sensible without the
  -- year in the number).
  reset_yearly boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  updated_by   uuid references auth.users (id) on delete set null,

  primary key (tenant_id, branch_id, doc_type),
  constraint document_series_branch_fkey foreign key (tenant_id, branch_id)
    references public.tenant_branches (tenant_id, id) on delete restrict,
  constraint document_series_doc_type_check check (doc_type in ('invoice', 'credit_note', 'receipt')),
  constraint document_series_prefix_format check (prefix ~ '^[A-Z0-9/-]{0,10}[A-Z/-]$'),
  constraint document_series_padding_range check (padding between 1 and 10),
  -- The rendered prefix fits document_sequences (12) and a number fits GST (16).
  constraint document_series_length check (
    char_length(prefix) + case when include_fy then 6 else 0 end <= 12
    and char_length(prefix) + case when include_fy then 6 else 0 end + padding <= 16
  )
);

-- Two branches never share a prefix for the same document type.
create unique index document_series_prefix_key on public.document_series (tenant_id, doc_type, prefix, include_fy);

comment on table public.document_series is
  'How each branch numbers each document type (GST: unique per GSTIN per financial year, max 16 characters).';

create trigger set_updated_at before update on public.document_series
  for each row execute function app_private.set_updated_at();

alter table public.document_series enable row level security;
revoke all on public.document_series from authenticated;
grant select on public.document_series to authenticated;
grant select, insert, update, delete on public.document_series to service_role;
create policy document_series_select_permitted on public.document_series
  for select to authenticated
  using (tenant_id in (select app_private.tenant_ids_with_permission('business_admin.settings.view')));

-- ── Financial year ─────────────────────────────────────────────────────────
-- '2026-27' for the business's financial year containing p_at, in its time
-- zone (tenant_settings.fy_start_month; April in India). With a January start
-- the label is still "start year - next year".
create or replace function app_private.financial_year(p_tenant_id uuid, p_at timestamptz default now())
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_settings public.tenant_settings%rowtype;
  v_local    timestamp;
  v_year     integer;
begin
  select * into v_settings from public.tenant_settings where tenant_id = p_tenant_id;
  if not found then
    raise exception 'business not found' using errcode = 'P0002';
  end if;
  v_local := p_at at time zone coalesce(v_settings.timezone, 'Asia/Kolkata');
  v_year := extract(year from v_local)::integer;
  if extract(month from v_local)::integer < v_settings.fy_start_month then
    v_year := v_year - 1;
  end if;
  return v_year::text || '-' || lpad(((v_year + 1) % 100)::text, 2, '0');
end;
$$;

-- '2026-27' → '26-27/', the part a series with include_fy adds.
create or replace function app_private.fy_part(p_financial_year text)
returns text
language sql
immutable
set search_path = ''
as $$ select substr(p_financial_year, 3, 2) || '-' || right(p_financial_year, 2) || '/' $$;

-- prefix + value padded to the minimum digits (never truncated).
create or replace function app_private.render_document_number(p_prefix text, p_padding smallint, p_value bigint)
returns text
language sql
immutable
set search_path = ''
as $$
  select p_prefix || case when char_length(p_value::text) >= p_padding then p_value::text
                          else lpad(p_value::text, p_padding, '0') end
$$;

-- ── Default series ─────────────────────────────────────────────────────────
-- Gives every active branch a series for p_doc_type (default branch first,
-- then by age), so defaults are stable and distinct. Idempotent.
create or replace function app_private.ensure_document_series(p_tenant_id uuid, p_doc_type text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch    record;
  v_settings  public.tenant_settings%rowtype;
  v_base      text;
  v_core      text;
  v_candidate text;
  v_n         integer;
  v_reset     boolean;
begin
  if p_doc_type is null or p_doc_type <> all (app_private.document_types()) then
    raise exception 'unknown document type: %', p_doc_type using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.tenant_branches b
    where b.tenant_id = p_tenant_id and b.is_active
      and not exists (select 1 from public.document_series s
                      where s.tenant_id = b.tenant_id and s.branch_id = b.id and s.doc_type = p_doc_type)
  ) then
    return;
  end if;

  -- One default-maker at a time per business, so candidates don't collide.
  perform 1 from public.tenants where id = p_tenant_id for update;
  select * into v_settings from public.tenant_settings where tenant_id = p_tenant_id;

  v_base := case p_doc_type
    when 'invoice' then coalesce(nullif(v_settings.invoice_settings ->> 'prefix', ''), 'INV')
    when 'credit_note' then 'CN'
    else 'RCT'
  end;
  v_core := rtrim(v_base, '/-');
  if v_base !~ '[/-]$' then
    v_base := v_base || '/';
  end if;
  v_reset := case when p_doc_type = 'invoice'
                  then coalesce((v_settings.invoice_settings ->> 'reset_yearly')::boolean, true)
                  else true end;

  for v_branch in
    select b.id from public.tenant_branches b
    where b.tenant_id = p_tenant_id and b.is_active
      and not exists (select 1 from public.document_series s
                      where s.tenant_id = b.tenant_id and s.branch_id = b.id and s.doc_type = p_doc_type)
    order by b.is_default desc, b.created_at, b.id
  loop
    v_n := 1;
    loop
      v_candidate := case when v_n = 1 then v_base
                          else left(v_core, 10 - char_length(v_n::text)) || v_n::text || '/' end;
      exit when not exists (select 1 from public.document_series s
                            where s.tenant_id = p_tenant_id and s.doc_type = p_doc_type
                              and s.prefix = v_candidate);
      v_n := v_n + 1;
    end loop;

    insert into public.document_series (tenant_id, branch_id, doc_type, prefix, include_fy, padding, reset_yearly)
    values (p_tenant_id, v_branch.id, p_doc_type, v_candidate,
            -- The year only when it still fits with 4 digits.
            char_length(v_candidate) <= 6, 4, v_reset);
  end loop;
end;
$$;

-- ── Taking a number (invoices, 6.6) ────────────────────────────────────────
-- { number, financial_year } for a document dated p_at. Gap-free inside the
-- caller's transaction (document_sequences row lock).
create or replace function app_private.take_document_number(
  p_tenant_id uuid, p_branch_id uuid, p_doc_type text, p_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_series public.document_series%rowtype;
  v_fy     text;
begin
  perform app_private.ensure_document_series(p_tenant_id, p_doc_type);
  select * into v_series from public.document_series
  where tenant_id = p_tenant_id and branch_id = p_branch_id and doc_type = p_doc_type;
  if not found then
    raise exception 'choose an active branch of this business' using errcode = '22023';
  end if;

  v_fy := app_private.financial_year(p_tenant_id, p_at);
  insert into public.document_sequences (tenant_id, branch_id, doc_type, financial_year, prefix, padding, next_value)
  values (
    p_tenant_id, p_branch_id, p_doc_type, v_fy,
    v_series.prefix || case when v_series.include_fy then app_private.fy_part(v_fy) else '' end,
    v_series.padding,
    case when v_series.reset_yearly then 1
         else coalesce((select ds.next_value from public.document_sequences ds
                        where ds.tenant_id = p_tenant_id and ds.branch_id = p_branch_id
                          and ds.doc_type = p_doc_type and ds.financial_year < v_fy
                        order by ds.financial_year desc limit 1), 1) end
  )
  on conflict (tenant_id, branch_id, doc_type, financial_year) do nothing;

  return jsonb_build_object(
    'number', app_private.next_document_number(p_tenant_id, p_branch_id, p_doc_type, v_fy),
    'financial_year', v_fy);
end;
$$;

revoke all on function app_private.document_types() from public;
revoke all on function app_private.financial_year(uuid, timestamptz) from public;
revoke all on function app_private.fy_part(text) from public;
revoke all on function app_private.render_document_number(text, smallint, bigint) from public;
revoke all on function app_private.ensure_document_series(uuid, text) from public;
revoke all on function app_private.take_document_number(uuid, uuid, text, timestamptz) from public;

-- ── The numbering page ─────────────────────────────────────────────────────
-- [{ branch_id, branch_name, is_default, gstin, prefix, include_fy, padding,
--    reset_yearly, financial_year, next_number }] for p_doc_type, one per
-- active branch (default series created on the way). next_number is a
-- preview: nothing is taken. Needs business_admin.settings.view.
create or replace function public.document_numbering(p_tenant_id uuid, p_doc_type text default 'invoice')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_fy   text;
begin
  if v_user is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  if not exists (
    select 1 from app_private.user_permission_keys(v_user, p_tenant_id) k
    where k = 'business_admin.settings.view'
  ) then
    raise exception 'you cannot see the numbering of this business' using errcode = '42501';
  end if;
  perform app_private.ensure_document_series(p_tenant_id, p_doc_type);
  v_fy := app_private.financial_year(p_tenant_id, now());

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'branch_id', b.id,
      'branch_name', b.name,
      'is_default', b.is_default,
      'gstin', b.gstin,
      'prefix', s.prefix,
      'include_fy', s.include_fy,
      'padding', s.padding,
      'reset_yearly', s.reset_yearly,
      'financial_year', v_fy,
      'next_number', app_private.render_document_number(
        coalesce(ds.prefix, s.prefix || case when s.include_fy then app_private.fy_part(v_fy) else '' end),
        coalesce(ds.padding, s.padding),
        coalesce(ds.next_value,
                 case when s.reset_yearly then 1
                      else coalesce((select p.next_value from public.document_sequences p
                                     where p.tenant_id = s.tenant_id and p.branch_id = s.branch_id
                                       and p.doc_type = s.doc_type and p.financial_year < v_fy
                                     order by p.financial_year desc limit 1), 1) end))
    ) order by b.is_default desc, b.name), '[]'::jsonb)
    from public.tenant_branches b
    join public.document_series s
      on s.tenant_id = b.tenant_id and s.branch_id = b.id and s.doc_type = p_doc_type
    left join public.document_sequences ds
      on ds.tenant_id = s.tenant_id and ds.branch_id = s.branch_id and ds.doc_type = s.doc_type
     and ds.financial_year = v_fy
    where b.tenant_id = p_tenant_id and b.is_active
  );
end;
$$;

-- p_config: prefix, include_fy, padding, reset_yearly (any). Applies at once:
-- this year's counter keeps counting with the new prefix and digits.
-- MZ019 when another branch already numbers with that prefix this year.
create or replace function public.set_document_series(
  p_tenant_id uuid, p_branch_id uuid, p_doc_type text, p_config jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := (select auth.uid());
  v_before   public.document_series%rowtype;
  v_after    public.document_series%rowtype;
  v_fy       text;
  v_rendered text;
begin
  perform app_private.require_branch_permission(p_tenant_id, 'business_admin.settings.update');
  perform app_private.require_active_tenant(p_tenant_id);
  perform app_private.reject_unknown_keys(p_config, array['prefix', 'include_fy', 'padding', 'reset_yearly']);
  perform app_private.ensure_document_series(p_tenant_id, p_doc_type);

  select * into v_before from public.document_series
  where tenant_id = p_tenant_id and branch_id = p_branch_id and doc_type = p_doc_type
  for update;
  if not found then
    raise exception 'choose an active branch of this business' using errcode = '22023';
  end if;

  update public.document_series s set
    prefix       = case when p_config ? 'prefix' then upper(btrim(coalesce(p_config ->> 'prefix', '')))
                        else s.prefix end,
    include_fy   = case when p_config ? 'include_fy' then (p_config ->> 'include_fy')::boolean
                        else s.include_fy end,
    padding      = case when p_config ? 'padding' then (p_config ->> 'padding')::smallint else s.padding end,
    reset_yearly = case when p_config ? 'reset_yearly' then (p_config ->> 'reset_yearly')::boolean
                        else s.reset_yearly end,
    updated_by   = v_user
  where s.tenant_id = p_tenant_id and s.branch_id = p_branch_id and s.doc_type = p_doc_type
  returning * into v_after;

  -- Numbers already given this year by another branch must stay unique.
  v_fy := app_private.financial_year(p_tenant_id, now());
  v_rendered := v_after.prefix || case when v_after.include_fy then app_private.fy_part(v_fy) else '' end;
  if exists (
    select 1 from public.document_sequences ds
    where ds.tenant_id = p_tenant_id and ds.doc_type = p_doc_type and ds.financial_year = v_fy
      and ds.branch_id <> p_branch_id and ds.prefix = v_rendered
  ) then
    raise exception 'another branch numbers with % this year', v_rendered
      using errcode = 'MZ019', detail = json_build_object('prefix', v_rendered)::text;
  end if;

  update public.document_sequences ds set prefix = v_rendered, padding = v_after.padding
  where ds.tenant_id = p_tenant_id and ds.branch_id = p_branch_id and ds.doc_type = p_doc_type
    and ds.financial_year = v_fy;

  perform app_private.record_audit(p_tenant_id, 'user', v_user, 'document_series.updated', 'tenant_branch',
    p_branch_id::text, jsonb_build_object('doc_type', p_doc_type,
      'before', to_jsonb(v_before), 'after', to_jsonb(v_after)));
end;
$$;

revoke all on function public.document_numbering(uuid, text) from public, anon;
revoke all on function public.set_document_series(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.document_numbering(uuid, text) to authenticated;
grant execute on function public.set_document_series(uuid, uuid, text, jsonb) to authenticated;
