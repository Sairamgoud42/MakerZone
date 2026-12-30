-- Phase 12 · Task 12.3: FAQs and the help centre (§8.D: "FAQs + help centre
-- articles (Markdown, categories, search), managed by the platform.
-- Contextual help links in the app.").
--
-- Platform content, the same for every business:
--
--   platform.help_categories  sections of the help centre
--   platform.help_articles    Markdown articles, draft or published
--   platform.faqs             short questions and answers, draft or published
--
-- All three are service-only. Anyone, signed in or not, reads what is
-- published through help_categories() / help_articles() / help_article() /
-- help_faqs(); platform admins (Super and Support Admins, with MFA) see drafts
-- and write through the admin_* functions, audited.
--
-- Search: Postgres full-text search (english) over an article's title
-- (weight A), summary (B) and body (C) through an expression index, and over
-- an FAQ's question and answer; plus a plain match on the title or question
-- for partial words.
--
-- Contextual help: articles and FAQs carry topic keys (e.g. 'appointments',
-- 'billing'); a page of the app links to the help for its topic.
--
-- Error codes: 22023 invalid input · P0002 not found · MZ032 a category still
-- has articles · 42501 not allowed.

-- ── Search document (also the index expression) ────────────────────────────
create or replace function app_private.help_search_document(p_title text, p_summary text, p_body text)
returns tsvector
language sql
immutable
parallel safe
set search_path = ''
as $$
  select setweight(to_tsvector('english'::regconfig, coalesce(p_title, '')), 'A')
      || setweight(to_tsvector('english'::regconfig, coalesce(p_summary, '')), 'B')
      || setweight(to_tsvector('english'::regconfig, coalesce(p_body, '')), 'C')
$$;

-- ── Tables ─────────────────────────────────────────────────────────────────
create table platform.help_categories (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null,
  name        text not null,
  description text,
  sort        integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null,

  constraint help_categories_slug_key unique (slug),
  constraint help_categories_slug check (
    char_length(slug) between 2 and 80 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint help_categories_name check (char_length(name) between 2 and 80),
  constraint help_categories_description check (description is null or char_length(description) <= 300),
  constraint help_categories_sort check (sort between 0 and 10000)
);

create table platform.help_articles (
  id           uuid primary key default gen_random_uuid(),
  category_id  uuid not null references platform.help_categories (id) on delete restrict,
  slug         text not null,
  title        text not null,
  summary      text,
  -- Markdown: headings, paragraphs, lists, emphasis, code, quotes and links.
  body         text not null,
  status       text not null default 'draft',
  topics       text[] not null default '{}',
  sort         integer not null default 0,
  published_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  updated_by   uuid references auth.users (id) on delete set null,

  constraint help_articles_slug_key unique (slug),
  constraint help_articles_slug check (
    char_length(slug) between 2 and 80 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint help_articles_title check (char_length(title) between 3 and 150),
  constraint help_articles_summary check (summary is null or char_length(summary) <= 300),
  constraint help_articles_body check (char_length(body) between 1 and 50000),
  constraint help_articles_status check (status in ('draft', 'published')),
  constraint help_articles_published check (status = 'draft' or published_at is not null),
  constraint help_articles_topics check (cardinality(topics) <= 10),
  constraint help_articles_sort check (sort between 0 and 10000)
);

create index help_articles_category_idx on platform.help_articles (category_id, sort);
create index help_articles_topics_idx on platform.help_articles using gin (topics);
create index help_articles_search_idx on platform.help_articles
  using gin (app_private.help_search_document(title, summary, body));

create table platform.faqs (
  id          uuid primary key default gen_random_uuid(),
  category_id uuid references platform.help_categories (id) on delete set null,
  question    text not null,
  -- Markdown, as articles.
  answer      text not null,
  status      text not null default 'draft',
  topics      text[] not null default '{}',
  sort        integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users (id) on delete set null,

  constraint faqs_question check (char_length(question) between 5 and 300),
  constraint faqs_answer check (char_length(answer) between 1 and 5000),
  constraint faqs_status check (status in ('draft', 'published')),
  constraint faqs_topics check (cardinality(topics) <= 10),
  constraint faqs_sort check (sort between 0 and 10000)
);

create index faqs_category_idx on platform.faqs (category_id, sort);
create index faqs_topics_idx on platform.faqs using gin (topics);

create trigger set_updated_at before update on platform.help_categories
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on platform.help_articles
  for each row execute function app_private.set_updated_at();
create trigger set_updated_at before update on platform.faqs
  for each row execute function app_private.set_updated_at();

comment on table platform.help_categories is 'Sections of the help centre (Task 12.3). Through the help functions only.';
comment on table platform.help_articles is 'Help centre articles in Markdown, draft or published (Task 12.3). Through the help functions only.';
comment on table platform.faqs is 'Frequently asked questions, draft or published (Task 12.3). Through the help functions only.';

alter table platform.help_categories enable row level security;
alter table platform.help_articles enable row level security;
alter table platform.faqs enable row level security;
revoke all on platform.help_categories, platform.help_articles, platform.faqs from authenticated, anon;
grant select, insert, update, delete on platform.help_categories, platform.help_articles, platform.faqs
  to service_role;

-- ── Helpers ────────────────────────────────────────────────────────────────
-- A topic key: lowercase, e.g. 'appointments' or 'settings.users'.
create or replace function app_private.help_topic_ok(p_topic text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_topic is not null and p_topic ~ '^[a-z][a-z0-9_.-]{1,39}$'
$$;

-- p_query for LIKE, with its wildcards taken literally.
create or replace function app_private.help_like(p_query text)
returns text
language sql
immutable
set search_path = ''
as $$
  select '%' || replace(replace(replace(p_query, '\', '\\'), '%', '\%'), '_', '\_') || '%'
$$;

-- A search as the caller typed it: 2 to 100 characters, or null for none.
create or replace function app_private.help_query(p_query text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_query text := nullif(btrim(p_query), '');
begin
  if v_query is not null and char_length(v_query) not between 2 and 100 then
    raise exception 'q: search with 2 to 100 characters' using errcode = '22023';
  end if;
  return v_query;
end;
$$;

create or replace function app_private.help_article_item(p_article platform.help_articles, p_admin boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'slug', p_article.slug,
    'title', p_article.title,
    'summary', p_article.summary,
    'category', jsonb_build_object('slug', c.slug, 'name', c.name),
    'topics', to_jsonb(p_article.topics),
    'published_at', p_article.published_at,
    'updated_at', p_article.updated_at
  ) || case when p_admin then jsonb_build_object(
    'id', p_article.id,
    'category_id', p_article.category_id,
    'status', p_article.status,
    'sort', p_article.sort
  ) else '{}'::jsonb end
  from platform.help_categories c
  where c.id = p_article.category_id
$$;

create or replace function app_private.help_faq_item(p_faq platform.faqs, p_admin boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_faq.id,
    'question', p_faq.question,
    'answer', p_faq.answer,
    'category', (select jsonb_build_object('slug', c.slug, 'name', c.name)
                 from platform.help_categories c where c.id = p_faq.category_id),
    'topics', to_jsonb(p_faq.topics),
    'updated_at', p_faq.updated_at
  ) || case when p_admin then jsonb_build_object(
    'category_id', p_faq.category_id,
    'status', p_faq.status,
    'sort', p_faq.sort
  ) else '{}'::jsonb end
$$;

revoke all on function app_private.help_search_document(text, text, text) from public;
revoke all on function app_private.help_topic_ok(text) from public;
revoke all on function app_private.help_like(text) from public;
revoke all on function app_private.help_query(text) from public;
revoke all on function app_private.help_article_item(platform.help_articles, boolean) from public;
revoke all on function app_private.help_faq_item(platform.faqs, boolean) from public;

-- ── Reading the help centre (anyone) ───────────────────────────────────────
-- Categories with something published in them, in order, with how many
-- articles each has.
create or replace function public.help_categories()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'slug', c.slug,
    'name', c.name,
    'description', c.description,
    'article_count', (select count(*) from platform.help_articles a
                      where a.category_id = c.id and a.status = 'published')
  ) order by c.sort, c.name), '[]'::jsonb)
  from platform.help_categories c
  where exists (select 1 from platform.help_articles a where a.category_id = c.id and a.status = 'published')
     or exists (select 1 from platform.faqs f where f.category_id = c.id and f.status = 'published')
$$;

-- Published articles: in a category, for a topic, or matching a search (best
-- match first); else all of them, in order.
create or replace function public.help_articles(
  p_category text default null,
  p_topic    text default null,
  p_query    text default null,
  p_limit    integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query text := app_private.help_query(p_query);
  v_ts    tsquery;
begin
  if p_topic is not null and not app_private.help_topic_ok(p_topic) then
    raise exception 'topic: use a topic key such as appointments' using errcode = '22023';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'limit: use 1 to 100' using errcode = '22023';
  end if;
  if v_query is not null then
    v_ts := websearch_to_tsquery('english'::regconfig, v_query);
  end if;

  return coalesce((
    select jsonb_agg(app_private.help_article_item(x.article, false)
                     order by x.rank desc, x.cat_sort, (x.article).sort, (x.article).title)
    from (
      select a as article, c.sort as cat_sort,
             case when v_ts is null then 0
                  else ts_rank(app_private.help_search_document(a.title, a.summary, a.body), v_ts)
                       + case when a.title ilike app_private.help_like(v_query) then 1 else 0 end
             end as rank
      from platform.help_articles a
      join platform.help_categories c on c.id = a.category_id
      where a.status = 'published'
        and (p_category is null or c.slug = p_category)
        and (p_topic is null or p_topic = any (a.topics))
        and (v_query is null
             or app_private.help_search_document(a.title, a.summary, a.body) @@ v_ts
             or a.title ilike app_private.help_like(v_query))
      order by rank desc, c.sort, a.sort, a.title
      limit p_limit
    ) x
  ), '[]'::jsonb);
end;
$$;

-- One published article with up to 5 others from its category.
create or replace function public.help_article(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_article platform.help_articles;
begin
  select * into v_article from platform.help_articles where slug = p_slug and status = 'published';
  if not found then
    raise exception 'article not found' using errcode = 'P0002';
  end if;
  return app_private.help_article_item(v_article, false) || jsonb_build_object(
    'body', v_article.body,
    'related', coalesce((
      select jsonb_agg(jsonb_build_object('slug', r.slug, 'title', r.title) order by r.sort, r.title)
      from (
        select a.slug, a.title, a.sort from platform.help_articles a
        where a.category_id = v_article.category_id and a.status = 'published' and a.id <> v_article.id
        order by a.sort, a.title
        limit 5
      ) r
    ), '[]'::jsonb)
  );
end;
$$;

-- Published FAQs: in a category, for a topic, or matching a search.
create or replace function public.help_faqs(
  p_category text default null,
  p_topic    text default null,
  p_query    text default null,
  p_limit    integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query text := app_private.help_query(p_query);
  v_ts    tsquery;
begin
  if p_topic is not null and not app_private.help_topic_ok(p_topic) then
    raise exception 'topic: use a topic key such as appointments' using errcode = '22023';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'limit: use 1 to 100' using errcode = '22023';
  end if;
  if v_query is not null then
    v_ts := websearch_to_tsquery('english'::regconfig, v_query);
  end if;

  return coalesce((
    select jsonb_agg(app_private.help_faq_item(x.faq, false)
                     order by x.rank desc, (x.faq).sort, (x.faq).created_at)
    from (
      select f as faq,
             case when v_ts is null then 0
                  else ts_rank(app_private.help_search_document(f.question, null, f.answer), v_ts)
                       + case when f.question ilike app_private.help_like(v_query) then 1 else 0 end
             end as rank
      from platform.faqs f
      left join platform.help_categories c on c.id = f.category_id
      where f.status = 'published'
        and (p_category is null or c.slug = p_category)
        and (p_topic is null or p_topic = any (f.topics))
        and (v_query is null
             or app_private.help_search_document(f.question, null, f.answer) @@ v_ts
             or f.question ilike app_private.help_like(v_query))
      order by rank desc, f.sort, f.created_at
      limit p_limit
    ) x
  ), '[]'::jsonb);
end;
$$;

-- ── Managing it (platform admins with MFA) ─────────────────────────────────
create or replace function app_private.require_help_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app_private.is_platform_admin() then
    raise exception 'platform admins only' using errcode = '42501';
  end if;
  return (select auth.uid());
end;
$$;

-- Text from p_data: trimmed; null when empty. Raises 22023 "key: …" when
-- required and missing, or outside min..max characters.
create or replace function app_private.help_text(
  p_data jsonb, p_key text, p_min integer, p_max integer, p_required boolean, p_what text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_text text;
begin
  if p_data ? p_key and jsonb_typeof(p_data -> p_key) not in ('string', 'null') then
    raise exception '%: expected text', p_key using errcode = '22023';
  end if;
  v_text := nullif(btrim(p_data ->> p_key), '');
  if v_text is null then
    if p_required then
      raise exception '%: %', p_key, p_what using errcode = '22023';
    end if;
    return null;
  end if;
  if char_length(v_text) not between p_min and p_max then
    raise exception '%: use % to % characters', p_key, p_min, p_max using errcode = '22023';
  end if;
  return v_text;
end;
$$;

create or replace function app_private.help_slug(p_data jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_slug text := app_private.help_text(p_data, 'slug', 2, 80, true, 'give it an address');
begin
  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    raise exception 'slug: use lowercase letters, digits and single hyphens' using errcode = '22023';
  end if;
  return v_slug;
end;
$$;

create or replace function app_private.help_sort(p_data jsonb)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
begin
  if not p_data ? 'sort' or p_data -> 'sort' = 'null'::jsonb then
    return 0;
  end if;
  if not app_private.json_whole_number_between(p_data -> 'sort', 0, 10000) then
    raise exception 'sort: use a whole number from 0 to 10000' using errcode = '22023';
  end if;
  return (p_data ->> 'sort')::integer;
end;
$$;

create or replace function app_private.help_status(p_data jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if not p_data ? 'status' or p_data -> 'status' = 'null'::jsonb then
    return 'draft';
  end if;
  if p_data ->> 'status' not in ('draft', 'published') or jsonb_typeof(p_data -> 'status') <> 'string' then
    raise exception 'status: choose draft or published' using errcode = '22023';
  end if;
  return p_data ->> 'status';
end;
$$;

create or replace function app_private.help_topics(p_data jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_topics text[];
begin
  if not p_data ? 'topics' or p_data -> 'topics' = 'null'::jsonb then
    return '{}';
  end if;
  if jsonb_typeof(p_data -> 'topics') <> 'array'
     or exists (select 1 from jsonb_array_elements(p_data -> 'topics') t where jsonb_typeof(t) <> 'string') then
    raise exception 'topics: expected a list of topic keys' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct lower(btrim(t)) order by lower(btrim(t))), '{}')
    into v_topics
  from jsonb_array_elements_text(p_data -> 'topics') t
  where btrim(t) <> '';
  if cardinality(v_topics) > 10 then
    raise exception 'topics: use at most 10' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_topics) t where not app_private.help_topic_ok(t)) then
    raise exception 'topics: use lowercase keys such as appointments or settings.users' using errcode = '22023';
  end if;
  return v_topics;
end;
$$;

-- A category id from p_data -> p_key, which must exist; null when allowed.
create or replace function app_private.help_category_ref(p_data jsonb, p_required boolean)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not p_data ? 'category_id' or p_data -> 'category_id' = 'null'::jsonb then
    if p_required then
      raise exception 'category_id: choose a category' using errcode = '22023';
    end if;
    return null;
  end if;
  begin
    v_id := (p_data ->> 'category_id')::uuid;
  exception when invalid_text_representation then
    raise exception 'category_id: choose a category' using errcode = '22023';
  end;
  if not exists (select 1 from platform.help_categories where id = v_id) then
    raise exception 'category_id: choose a category' using errcode = '22023';
  end if;
  return v_id;
end;
$$;

revoke all on function app_private.require_help_admin() from public;
revoke all on function app_private.help_text(jsonb, text, integer, integer, boolean, text) from public;
revoke all on function app_private.help_slug(jsonb) from public;
revoke all on function app_private.help_sort(jsonb) from public;
revoke all on function app_private.help_status(jsonb) from public;
revoke all on function app_private.help_topics(jsonb) from public;
revoke all on function app_private.help_category_ref(jsonb, boolean) from public;

-- Everything, drafts too: { categories, articles (without bodies), faqs }.
create or replace function public.admin_list_help()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_help_admin();
  return jsonb_build_object(
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'slug', c.slug,
        'name', c.name,
        'description', c.description,
        'sort', c.sort,
        'article_count', (select count(*) from platform.help_articles a where a.category_id = c.id),
        'faq_count', (select count(*) from platform.faqs f where f.category_id = c.id),
        'updated_at', c.updated_at
      ) order by c.sort, c.name)
      from platform.help_categories c
    ), '[]'::jsonb),
    'articles', coalesce((
      select jsonb_agg(app_private.help_article_item(a, true) order by c.sort, a.sort, a.title)
      from platform.help_articles a join platform.help_categories c on c.id = a.category_id
    ), '[]'::jsonb),
    'faqs', coalesce((
      select jsonb_agg(app_private.help_faq_item(f, true) order by f.sort, f.created_at)
      from platform.faqs f
    ), '[]'::jsonb)
  );
end;
$$;

-- One article, draft or published, with its body.
create or replace function public.admin_help_article(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_article platform.help_articles;
begin
  perform app_private.require_help_admin();
  select * into v_article from platform.help_articles where id = p_id;
  if not found then
    raise exception 'article not found' using errcode = 'P0002';
  end if;
  return app_private.help_article_item(v_article, true) || jsonb_build_object('body', v_article.body);
end;
$$;

-- Without p_id, creates. p_data: { slug, name, description?, sort? }.
create or replace function public.admin_save_help_category(p_data jsonb, p_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_help_admin();
  v_before platform.help_categories;
  v_row    platform.help_categories;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_data, array['slug', 'name', 'description', 'sort']);
  v_row.slug := app_private.help_slug(p_data);
  v_row.name := app_private.help_text(p_data, 'name', 2, 80, true, 'give it a name');
  v_row.description := app_private.help_text(p_data, 'description', 1, 300, false, null);
  v_row.sort := app_private.help_sort(p_data);

  if p_id is not null then
    select * into v_before from platform.help_categories where id = p_id for update;
    if not found then
      raise exception 'category not found' using errcode = 'P0002';
    end if;
  end if;
  if exists (select 1 from platform.help_categories where slug = v_row.slug and id is distinct from p_id) then
    raise exception 'slug: another category uses this address' using errcode = '22023';
  end if;

  if p_id is null then
    insert into platform.help_categories (slug, name, description, sort, updated_by)
    values (v_row.slug, v_row.name, v_row.description, v_row.sort, v_admin)
    returning * into v_row;
  else
    update platform.help_categories
    set slug = v_row.slug, name = v_row.name, description = v_row.description, sort = v_row.sort,
        updated_by = v_admin
    where id = p_id
    returning * into v_row;
  end if;
  perform app_private.record_audit(null, 'platform_admin', v_admin,
    case when p_id is null then 'help.category_created' else 'help.category_updated' end,
    'help_category', v_row.id::text, jsonb_build_object(
      'before', case when p_id is null then null
                     else jsonb_build_object('slug', v_before.slug, 'name', v_before.name) end,
      'after', jsonb_build_object('slug', v_row.slug, 'name', v_row.name)));
  return v_row.id;
end;
$$;

-- Only when no article is in it; its FAQs stay, without a category.
create or replace function public.admin_delete_help_category(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := app_private.require_help_admin();
  v_row   platform.help_categories;
begin
  select * into v_row from platform.help_categories where id = p_id for update;
  if not found then
    raise exception 'category not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from platform.help_articles where category_id = p_id) then
    raise exception 'this category has articles: move or delete them first' using errcode = 'MZ032';
  end if;
  delete from platform.help_categories where id = p_id;
  perform app_private.record_audit(null, 'platform_admin', v_admin, 'help.category_deleted',
    'help_category', p_id::text, jsonb_build_object('slug', v_row.slug, 'name', v_row.name));
end;
$$;

-- Without p_id, creates. p_data: { category_id, slug, title, summary?, body,
-- status?, topics?, sort? }. Publishing the first time sets published_at.
create or replace function public.admin_save_help_article(p_data jsonb, p_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_help_admin();
  v_before platform.help_articles;
  v_row    platform.help_articles;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_data,
    array['category_id', 'slug', 'title', 'summary', 'body', 'status', 'topics', 'sort']);
  v_row.category_id := app_private.help_category_ref(p_data, true);
  v_row.slug := app_private.help_slug(p_data);
  v_row.title := app_private.help_text(p_data, 'title', 3, 150, true, 'give it a title');
  v_row.summary := app_private.help_text(p_data, 'summary', 1, 300, false, null);
  v_row.body := app_private.help_text(p_data, 'body', 1, 50000, true, 'write the article');
  v_row.status := app_private.help_status(p_data);
  v_row.topics := app_private.help_topics(p_data);
  v_row.sort := app_private.help_sort(p_data);

  if p_id is not null then
    select * into v_before from platform.help_articles where id = p_id for update;
    if not found then
      raise exception 'article not found' using errcode = 'P0002';
    end if;
  end if;
  if exists (select 1 from platform.help_articles where slug = v_row.slug and id is distinct from p_id) then
    raise exception 'slug: another article uses this address' using errcode = '22023';
  end if;
  v_row.published_at := coalesce(v_before.published_at,
    case when v_row.status = 'published' then now() end);

  if p_id is null then
    insert into platform.help_articles
      (category_id, slug, title, summary, body, status, topics, sort, published_at, updated_by)
    values (v_row.category_id, v_row.slug, v_row.title, v_row.summary, v_row.body, v_row.status,
            v_row.topics, v_row.sort, v_row.published_at, v_admin)
    returning * into v_row;
  else
    update platform.help_articles
    set category_id = v_row.category_id, slug = v_row.slug, title = v_row.title, summary = v_row.summary,
        body = v_row.body, status = v_row.status, topics = v_row.topics, sort = v_row.sort,
        published_at = v_row.published_at, updated_by = v_admin
    where id = p_id
    returning * into v_row;
  end if;
  perform app_private.record_audit(null, 'platform_admin', v_admin,
    case when p_id is null then 'help.article_created' else 'help.article_updated' end,
    'help_article', v_row.id::text, jsonb_build_object(
      'before', case when p_id is null then null
                     else jsonb_build_object('slug', v_before.slug, 'title', v_before.title,
                                             'status', v_before.status) end,
      'after', jsonb_build_object('slug', v_row.slug, 'title', v_row.title, 'status', v_row.status)));
  return v_row.id;
end;
$$;

create or replace function public.admin_delete_help_article(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := app_private.require_help_admin();
  v_row   platform.help_articles;
begin
  delete from platform.help_articles where id = p_id returning * into v_row;
  if not found then
    raise exception 'article not found' using errcode = 'P0002';
  end if;
  perform app_private.record_audit(null, 'platform_admin', v_admin, 'help.article_deleted',
    'help_article', p_id::text, jsonb_build_object('slug', v_row.slug, 'title', v_row.title));
end;
$$;

-- Without p_id, creates. p_data: { category_id?, question, answer, status?,
-- topics?, sort? }.
create or replace function public.admin_save_faq(p_data jsonb, p_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := app_private.require_help_admin();
  v_before platform.faqs;
  v_row    platform.faqs;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'expected an object' using errcode = '22023';
  end if;
  perform app_private.reject_unknown_keys(p_data,
    array['category_id', 'question', 'answer', 'status', 'topics', 'sort']);
  v_row.category_id := app_private.help_category_ref(p_data, false);
  v_row.question := app_private.help_text(p_data, 'question', 5, 300, true, 'write the question');
  v_row.answer := app_private.help_text(p_data, 'answer', 1, 5000, true, 'write the answer');
  v_row.status := app_private.help_status(p_data);
  v_row.topics := app_private.help_topics(p_data);
  v_row.sort := app_private.help_sort(p_data);

  if p_id is null then
    insert into platform.faqs (category_id, question, answer, status, topics, sort, updated_by)
    values (v_row.category_id, v_row.question, v_row.answer, v_row.status, v_row.topics, v_row.sort, v_admin)
    returning * into v_row;
  else
    select * into v_before from platform.faqs where id = p_id for update;
    if not found then
      raise exception 'question not found' using errcode = 'P0002';
    end if;
    update platform.faqs
    set category_id = v_row.category_id, question = v_row.question, answer = v_row.answer,
        status = v_row.status, topics = v_row.topics, sort = v_row.sort, updated_by = v_admin
    where id = p_id
    returning * into v_row;
  end if;
  perform app_private.record_audit(null, 'platform_admin', v_admin,
    case when p_id is null then 'help.faq_created' else 'help.faq_updated' end,
    'faq', v_row.id::text, jsonb_build_object(
      'before', case when p_id is null then null
                     else jsonb_build_object('question', v_before.question, 'status', v_before.status) end,
      'after', jsonb_build_object('question', v_row.question, 'status', v_row.status)));
  return v_row.id;
end;
$$;

create or replace function public.admin_delete_faq(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := app_private.require_help_admin();
  v_row   platform.faqs;
begin
  delete from platform.faqs where id = p_id returning * into v_row;
  if not found then
    raise exception 'question not found' using errcode = 'P0002';
  end if;
  perform app_private.record_audit(null, 'platform_admin', v_admin, 'help.faq_deleted',
    'faq', p_id::text, jsonb_build_object('question', v_row.question));
end;
$$;

revoke all on function public.help_categories() from public;
revoke all on function public.help_articles(text, text, text, integer) from public;
revoke all on function public.help_article(text) from public;
revoke all on function public.help_faqs(text, text, text, integer) from public;
revoke all on function public.admin_list_help() from public, anon;
revoke all on function public.admin_help_article(uuid) from public, anon;
revoke all on function public.admin_save_help_category(jsonb, uuid) from public, anon;
revoke all on function public.admin_delete_help_category(uuid) from public, anon;
revoke all on function public.admin_save_help_article(jsonb, uuid) from public, anon;
revoke all on function public.admin_delete_help_article(uuid) from public, anon;
revoke all on function public.admin_save_faq(jsonb, uuid) from public, anon;
revoke all on function public.admin_delete_faq(uuid) from public, anon;
-- The help centre is public: signed in or not.
grant execute on function public.help_categories() to anon, authenticated;
grant execute on function public.help_articles(text, text, text, integer) to anon, authenticated;
grant execute on function public.help_article(text) to anon, authenticated;
grant execute on function public.help_faqs(text, text, text, integer) to anon, authenticated;
grant execute on function public.admin_list_help() to authenticated;
grant execute on function public.admin_help_article(uuid) to authenticated;
grant execute on function public.admin_save_help_category(jsonb, uuid) to authenticated;
grant execute on function public.admin_delete_help_category(uuid) to authenticated;
grant execute on function public.admin_save_help_article(jsonb, uuid) to authenticated;
grant execute on function public.admin_delete_help_article(uuid) to authenticated;
grant execute on function public.admin_save_faq(jsonb, uuid) to authenticated;
grant execute on function public.admin_delete_faq(uuid) to authenticated;

-- ── Starter content ────────────────────────────────────────────────────────
-- A few published articles and questions so the help centre isn't empty.
-- Platform admins edit or replace them under Help centre in the admin portal.
insert into platform.help_categories (slug, name, description, sort) values
  ('getting-started', 'Getting started', 'Set up your business and your team, and get help from us.', 10),
  ('appointments', 'Appointments and booking', 'The calendar, online booking and booking rules.', 20),
  ('billing', 'Your plan and billing', 'Trials, plans and paying for MakerZone.', 30),
  ('account', 'Account and security', 'Signing in safely and who can do what.', 40);

insert into platform.help_articles (category_id, slug, title, summary, body, status, topics, sort, published_at)
select c.id, a.slug, a.title, a.summary, btrim(a.body, E'\n'), 'published', a.topics, a.sort, now()
from (values
  ('getting-started', 'set-up-your-business', 'Set up your business',
   'The first things to do after you sign up.', array['onboarding', 'settings'], 10, $md$
When you sign up, MakerZone creates your business on a free trial and opens the setup steps. You can come back to any of these later under **Settings**.

## 1. Your business details

Under **Settings → Business settings**, check your business's name, address, time zone and currency. Invoices and reminders use them.

## 2. Branding

Under **Settings → Branding**, add your logo and colours. Your booking page, invoices and emails use them.

## 3. Services and staff

- Add what you sell under **Business → Services**, with prices and durations.
- Add the people who do the work under **Business → Staff**.

## 4. Your team

Under **Settings → Users**, choose **Invite someone**, enter their email and choose their roles. Each role decides what they can see and do.

> Start with a few services and one staff member, try a booking, then add the rest.
$md$),
  ('getting-started', 'get-help-from-support', 'Get help from MakerZone support',
   'Open a ticket when the help centre doesn''t answer your question.', array['support'], 20, $md$
If the help centre doesn't answer your question, ask us.

1. Open **Help → Support** in the sidebar and choose **New ticket**.
2. Choose what it is about and how urgent it is, and describe what happened.
3. On the ticket, add screenshots or PDFs under **Files** if they help show the problem.

We answer on the ticket and tell you by email and in the app. You can reply, close the ticket, and rate the help once it is resolved.

## How quickly we reply

- **Urgent:** within 4 hours
- **High:** within 8 hours
- **Normal:** within 24 hours
- **Low:** within 72 hours

Never send passwords, one-time codes or card numbers in a ticket.
$md$),
  ('appointments', 'book-an-appointment', 'Book an appointment',
   'Add appointments for walk-ins and phone calls from the calendar.', array['appointments', 'calendar'], 10, $md$
1. Open **Appointments → Calendar**.
2. Choose **New appointment**. To see when a service and a staff member are free, use **Appointments → Find a time**.
3. Choose the customer (or add a new one), the services, the staff member and the time, then save.

The appointment shows on its branch's calendar. From there you can move it, mark it completed or a no-show, or cancel it.
$md$),
  ('appointments', 'online-booking', 'Let customers book online',
   'Your booking page, and the rules for what customers can book.', array['appointments', 'booking'], 20, $md$
Your business has its own booking page, where customers choose a service, a staff member and a time without calling you. Online bookings appear in the calendar, marked as booked online.

## Booking rules

Under **Appointments → Booking rules**, set how far ahead customers can book, until when they can cancel or move a booking, and when reminders are sent.

## Holidays

Under **Appointments → Holidays**, close the business for a day or part of one. Customers can't book then.
$md$),
  ('billing', 'your-plan', 'Your trial, plan and payments',
   'What happens when your trial ends, and when a payment fails.', array['billing', 'subscription'], 10, $md$
Every business starts on a free trial. **Settings → Subscription** shows your plan, what it includes, how much of it you use, and the key dates. We remind you 3 days before your trial ends.

## Choosing a plan

Choose a plan and a billing cycle on the subscription page and pay online. The first payment is taken at once; a business still in its trial gives up the days left.

## If a payment fails

1. A failed renewal is tried again for a few days.
2. If it still can't be paid, your business has 7 days of grace.
3. Then it becomes read-only for 30 days: you can see everything but not add or change things.
4. After that, it is suspended until you pay.

Paying at any point puts everything back. MakerZone support answers whatever the state of your plan.
$md$),
  ('account', 'two-step-sign-in', 'Turn on two-step sign-in',
   'Ask for a code from your phone as well as your password.', array['security', 'account'], 10, $md$
Two-step sign-in asks for a code from an authenticator app after your password, so a stolen password isn't enough to get in.

1. Open **Settings → Security**.
2. Under **Two-step sign-in**, scan the QR code with an authenticator app, such as Google Authenticator or Microsoft Authenticator.
3. Type the 6-digit code the app shows.

From then on, you enter a code from the app when you sign in. **Recent sign-in activity** on the same page shows when and where your account was used.
$md$),
  ('account', 'roles-and-permissions', 'Who can do what: roles',
   'Roles decide what each person in your business can see and do.', array['settings.users', 'settings.roles'], 20, $md$
What someone can see and do in your business depends on their roles.

- **Settings → Roles** lists the roles, such as Owner, Business Admin and Staff, and what each may do. You can add your own.
- **Settings → Users** shows who has access, their roles and their branches.

Nobody can give others permissions they don't have themselves, and nobody is invited as Owner: ownership is transferred.
$md$)
) as a (category, slug, title, summary, topics, sort, body)
join platform.help_categories c on c.slug = a.category;


insert into platform.faqs (category_id, question, answer, status, topics, sort)
select c.id, f.question, f.answer, 'published', f.topics, f.sort
from (values
  ('getting-started', 'How do I invite my staff?',
   'Under **Settings → Users**, choose **Invite someone**, enter their email and choose their roles and branches. They get an email with a link to join.',
   array['settings.users', 'staff'], 10),
  ('getting-started', 'How quickly does support reply?',
   'Within 4 hours for urgent tickets, 8 for high, 24 for normal and 72 for low. Open a ticket under **Help → Support**.',
   array['support'], 20),
  ('billing', 'What happens when my free trial ends?',
   'Choose a plan under **Settings → Subscription** before it ends; we remind you 3 days before. When a trial ends unpaid, the business stops until you choose and pay for a plan.',
   array['billing', 'subscription'], 10),
  ('account', 'Is my business''s data kept private?',
   'Yes. Each business''s data is kept apart from every other business''s, and important changes are recorded in an audit log. Turn on two-step sign-in under **Settings → Security** for extra protection.',
   array['security'], 10),
  (null, 'Can I use MakerZone on my phone or tablet?',
   'Yes. MakerZone works in the browser on phones, tablets and computers.',
   array[]::text[], 100)
) as f (category, question, answer, topics, sort)
left join platform.help_categories c on c.slug = f.category;
