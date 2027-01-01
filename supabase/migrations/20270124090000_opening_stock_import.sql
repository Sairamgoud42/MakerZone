-- Task 13.3: opening stock from Excel or CSV (FR-INV-12, §8.E).
--
-- The import framework of Task 6.12 gets a third kind, opening_stock: one row
-- per item and warehouse (warehouse code or name, SKU or barcode, quantity,
-- cost each). The app matches the warehouses and items and checks every row
-- (the preview); commit_import_job then counts each ready row on its own, as
-- record_opening_stock does for one line, so a row that fails leaves the
-- others. The ledger lines of an import share its id (source import_job).
--
-- Who: core.import_export.create and inventory.stock.create, with the
-- Inventory module; each row also needs access to its warehouse's branch.

alter table public.import_jobs drop constraint import_jobs_entity_check;
alter table public.import_jobs add constraint import_jobs_entity_check
  check (entity in ('customers', 'services', 'opening_stock'));

-- ── One opening-stock line ─────────────────────────────────────────────────
-- Counts p_quantity of a variant at a warehouse: the rules of
-- record_opening_stock for one line (22023 with a readable message). No cost:
-- the variant's purchase price, else 0. Doesn't audit; its caller does.
create or replace function app_private.record_opening_line(
  p_tenant_id    uuid,
  p_warehouse_id uuid,
  p_variant_id   uuid,
  p_quantity     numeric,
  p_unit_cost    numeric,
  p_source_type  text,
  p_source_id    uuid,
  p_note         text
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_warehouse public.warehouses;
  v_cost      numeric := p_unit_cost;
begin
  select * into v_warehouse from public.warehouses w
  where w.tenant_id = p_tenant_id and w.id = p_warehouse_id and w.deleted_at is null;
  if not found then
    raise exception 'this warehouse isn''t there any more' using errcode = '22023';
  end if;
  if not app_private.has_branch_permission(p_tenant_id, 'inventory.stock.create', v_warehouse.branch_id) then
    raise exception 'you can''t count stock at % (another branch)', v_warehouse.name using errcode = '22023';
  end if;
  if not exists (select 1 from public.product_variants v
                 where v.tenant_id = p_tenant_id and v.id = p_variant_id and v.deleted_at is null) then
    raise exception 'this item isn''t in the catalogue any more' using errcode = '22023';
  end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity > 1000000000 then
    raise exception 'enter a quantity above 0' using errcode = '22023';
  end if;
  if v_cost is not null and v_cost not between 0 and 10000000 then
    raise exception 'enter a cost from 0 to 1,00,00,000' using errcode = '22023';
  end if;
  if v_cost is null then
    select coalesce(v.purchase_price, 0) into v_cost from public.product_variants v
    where v.tenant_id = p_tenant_id and v.id = p_variant_id;
  end if;

  -- Lock first, so two counts of the same item can't both pass.
  insert into public.stock_balances (tenant_id, variant_id, warehouse_id)
  values (p_tenant_id, p_variant_id, p_warehouse_id)
  on conflict do nothing;
  perform 1 from public.stock_balances b
  where b.tenant_id = p_tenant_id and b.variant_id = p_variant_id and b.warehouse_id = p_warehouse_id
  for update;
  if exists (select 1 from public.inventory_transactions t
             where t.tenant_id = p_tenant_id and t.variant_id = p_variant_id and t.warehouse_id = p_warehouse_id) then
    raise exception 'this item already has stock movements at this warehouse' using errcode = '22023';
  end if;

  perform app_private.stock_move(p_tenant_id, p_warehouse_id, p_variant_id, 'opening', p_quantity, 0, v_cost,
    p_source_type, p_source_id, p_note);
end;
$$;
revoke all on function app_private.record_opening_line(uuid, uuid, uuid, numeric, numeric, text, uuid, text)
  from public;

-- ── Permissions per kind (as in 20261204100000, with opening stock) ─────────
create or replace function app_private.require_import_permission(p_tenant_id uuid, p_entity text)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  perform app_private.require_permission(p_tenant_id, 'core.import_export.create');
  if p_entity = 'customers' then
    perform app_private.require_permission(p_tenant_id, 'core.customer.create');
  elsif p_entity = 'services' then
    -- The catalogue is business-wide: all branches (as create_service).
    perform app_private.require_branch_permission(p_tenant_id, 'core.service.create');
  elsif p_entity = 'opening_stock' then
    -- Each row also needs its warehouse's branch (record_opening_line).
    perform app_private.require_permission(p_tenant_id, 'inventory.stock.create');
    perform app_private.require_inventory_module(p_tenant_id);
  else
    raise exception 'unknown import: %', p_entity using errcode = '22023';
  end if;
end;
$$;
revoke all on function app_private.require_import_permission(uuid, text) from public;

-- ── Existing records (as in 20261204100000, with opening stock) ─────────────
-- opening_stock: p_values { pairs: ["<warehouse id>:<variant id>", …] } →
-- { pairs: those that already have stock movements }.
create or replace function public.find_existing_keys(p_tenant_id uuid, p_entity text, p_values jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_list text[];
begin
  perform app_private.require_import_permission(p_tenant_id, p_entity);
  if p_entity = 'customers' then
    return jsonb_build_object(
      'phones', coalesce((select jsonb_agg(distinct c.phone_e164) from public.customers c
        where c.tenant_id = p_tenant_id and c.deleted_at is null
          and c.phone_e164 in (select jsonb_array_elements_text(coalesce(p_values -> 'phones', '[]')))), '[]'),
      'emails', coalesce((select jsonb_agg(distinct c.email::text) from public.customers c
        where c.tenant_id = p_tenant_id and c.deleted_at is null
          and lower(c.email::text) in (select lower(jsonb_array_elements_text(coalesce(p_values -> 'emails', '[]'))))), '[]'),
      'codes', coalesce((select jsonb_agg(distinct c.code) from public.customers c
        where c.tenant_id = p_tenant_id and c.deleted_at is null
          and c.code in (select jsonb_array_elements_text(coalesce(p_values -> 'codes', '[]')))), '[]'));
  end if;
  if p_entity = 'opening_stock' then
    return jsonb_build_object('pairs', coalesce((
      select jsonb_agg(distinct b.warehouse_id::text || ':' || b.variant_id::text)
      from public.stock_balances b
      where b.tenant_id = p_tenant_id
        and b.warehouse_id::text || ':' || b.variant_id::text
            in (select jsonb_array_elements_text(coalesce(p_values -> 'pairs', '[]')))
        and exists (select 1 from public.inventory_transactions t
                    where t.tenant_id = b.tenant_id and t.variant_id = b.variant_id
                      and t.warehouse_id = b.warehouse_id)), '[]'));
  end if;
  select array_agg(lower(v)) into v_list from jsonb_array_elements_text(coalesce(p_values -> 'names', '[]')) v;
  return jsonb_build_object('names', coalesce((select jsonb_agg(distinct lower(s.name)) from public.services s
    where s.tenant_id = p_tenant_id and s.deleted_at is null and lower(s.name) = any (v_list)), '[]'));
end;
$$;

-- ── Running an import (as in 20261204100000, with opening stock) ────────────
create or replace function public.commit_import_job(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user       uuid := (select auth.uid());
  v_job        public.import_jobs%rowtype;
  v_row        jsonb;
  v_line       integer;
  v_category   text;
  v_categories jsonb := '{}'::jsonb;
  v_cat_id     uuid;
  v_done       integer := 0;
  v_failed     integer := 0;
  v_errors     jsonb := '[]'::jsonb;
  v_status     text;
begin
  select * into v_job from public.import_jobs where id = p_job_id for update;
  if not found or v_job.tenant_id not in (select app_private.current_user_tenant_ids()) then
    raise exception 'import not found' using errcode = 'P0002';
  end if;
  perform app_private.require_import_permission(v_job.tenant_id, v_job.entity);
  perform app_private.require_active_tenant(v_job.tenant_id);

  if v_job.status <> 'validated' then
    if v_job.status = 'cancelled' then
      raise exception 'this import was cancelled' using errcode = '22023';
    end if;
    return jsonb_build_object('status', v_job.status, 'rows_total', v_job.rows_total,
      'rows_succeeded', v_job.rows_succeeded, 'rows_failed', v_job.rows_failed);
  end if;

  for v_row in select e from jsonb_array_elements(coalesce(v_job.rows, '[]'::jsonb)) as t (e) loop
    v_line := (v_row ->> 'line')::integer;
    begin
      if v_job.entity = 'customers' then
        perform public.create_customer(v_job.tenant_id,
          (v_row -> 'data') || jsonb_build_object('source', 'import'));
      elsif v_job.entity = 'opening_stock' then
        perform app_private.record_opening_line(v_job.tenant_id,
          app_private.json_uuid(v_row -> 'data' -> 'warehouse_id'),
          app_private.json_uuid(v_row -> 'data' -> 'variant_id'),
          app_private.json_quantity(v_row -> 'data' -> 'quantity'),
          app_private.json_money(v_row -> 'data' -> 'unit_cost'),
          'import_job', v_job.id, 'Imported from ' || coalesce(v_job.file_name, 'a file'));
      else
        -- Categories by name: an existing one, or created once for the whole import.
        v_cat_id := null;
        v_category := nullif(btrim(v_row ->> 'category'), '');
        if v_category is not null then
          v_cat_id := (v_categories ->> lower(v_category))::uuid;
          if v_cat_id is null then
            select id into v_cat_id from public.service_categories
            where tenant_id = v_job.tenant_id and deleted_at is null and lower(name) = lower(v_category)
            order by sort limit 1;
            if v_cat_id is null then
              v_cat_id := public.create_service_category(v_job.tenant_id, v_category);
            end if;
            v_categories := v_categories || jsonb_build_object(lower(v_category), v_cat_id);
          end if;
        end if;
        perform public.create_service(v_job.tenant_id,
          (v_row -> 'data') || jsonb_build_object('category_id', v_cat_id));
      end if;
      v_done := v_done + 1;
    exception when others then
      -- Only this row is undone (a category it created goes with it).
      v_failed := v_failed + 1;
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'line', v_line, 'column', null, 'message', app_private.import_error_message(sqlstate, sqlerrm)));
      if v_category is not null and v_categories ? lower(v_category)
         and not exists (select 1 from public.service_categories where id = v_cat_id) then
        v_categories := v_categories - lower(v_category);
      end if;
    end;
  end loop;

  -- Rows refused in the preview count as failed too.
  v_failed := v_job.rows_total - v_done;
  v_status := case when v_done = 0 then 'failed' when v_failed = 0 then 'completed' else 'partially_completed' end;
  update public.import_jobs set
    status = v_status,
    rows_succeeded = v_done,
    rows_failed = v_failed,
    errors = v_job.errors || v_errors,
    rows = null,
    completed_at = now()
  where id = v_job.id;

  perform app_private.record_audit(v_job.tenant_id, 'user', v_user, 'import.completed', 'import_job',
    v_job.id::text, jsonb_build_object('entity', v_job.entity, 'status', v_status,
      'rows_total', v_job.rows_total, 'rows_succeeded', v_done, 'rows_failed', v_failed));
  return jsonb_build_object('status', v_status, 'rows_total', v_job.rows_total,
    'rows_succeeded', v_done, 'rows_failed', v_failed);
end;
$$;

revoke all on function public.find_existing_keys(uuid, text, jsonb) from public, anon;
revoke all on function public.commit_import_job(uuid) from public, anon;
grant execute on function public.find_existing_keys(uuid, text, jsonb) to authenticated;
grant execute on function public.commit_import_job(uuid) to authenticated;
