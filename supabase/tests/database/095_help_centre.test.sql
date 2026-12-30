-- Task 12.3: FAQs and the help centre (migration 20270114090000).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(44);

-- P Super Admin · M signed in, not an admin · nobody signed in: anon.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000009501', 'p@example.com', now()),
  ('00000000-0000-0000-0000-000000009502', 'm@example.com', now());
insert into platform.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-000000009501', 'super_admin');

create function pg_temp.login(p_user uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;
create function pg_temp.anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  perform set_config('role', 'anon', true);
end;
$$;
create function pg_temp.as_admin() returns void language sql as $$
  select pg_temp.login('00000000-0000-0000-0000-000000009501', 'aal2')
$$;
grant execute on function pg_temp.login(uuid, text), pg_temp.anon(), pg_temp.as_admin() to authenticated, anon;

create temp table ids (name text primary key, id uuid);
grant select, insert, update on ids to authenticated, anon;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
grant execute on function pg_temp.id(text) to authenticated, anon;
-- The slugs of a list of articles (or questions of FAQs), in order.
create function pg_temp.slugs(p_items jsonb) returns text[] language sql immutable as $$
  select coalesce(array_agg(i ->> 'slug' order by n), '{}') from jsonb_array_elements(p_items) with ordinality t(i, n)
$$;
create function pg_temp.questions(p_items jsonb) returns text[] language sql immutable as $$
  select coalesce(array_agg(i ->> 'question' order by n), '{}') from jsonb_array_elements(p_items) with ordinality t(i, n)
$$;
grant execute on function pg_temp.slugs(jsonb), pg_temp.questions(jsonb) to authenticated, anon;

-- ── Privileges ─────────────────────────────────────────────────────────────
select ok(not has_table_privilege('anon', 'platform.help_articles', 'select')
  and not has_table_privilege('authenticated', 'platform.help_articles', 'select, insert, update, delete')
  and not has_table_privilege('authenticated', 'platform.help_categories', 'select, insert')
  and not has_table_privilege('authenticated', 'platform.faqs', 'select, insert'),
  'the help centre is only reached through the functions');

-- ── Reading, signed out ────────────────────────────────────────────────────
do $$ begin perform pg_temp.anon(); end $$;
select is((select array_agg(c ->> 'slug' || ' ' || (c ->> 'article_count') order by n)
           from jsonb_array_elements(public.help_categories()) with ordinality t(c, n)),
  array['getting-started 2', 'appointments 2', 'billing 1', 'account 2'],
  'anyone sees the categories in order, with their articles counted');
select is(pg_temp.slugs(public.help_articles(p_category => 'appointments')),
  array['book-an-appointment', 'online-booking'], 'the articles of a category, in order');
select is(public.help_article('book-an-appointment') -> 'related',
  '[{"slug": "online-booking", "title": "Let customers book online"}]', 'an article with others from its category');
select ok(public.help_article('book-an-appointment') ->> 'body' like '1. Open **Appointments → Calendar**.%',
  'with its Markdown, trimmed');
select is(public.help_article('book-an-appointment') -> 'category',
  '{"slug": "appointments", "name": "Appointments and booking"}', 'and its category');
select throws_ok($$select public.help_article('nope')$$, 'P0002', 'article not found', 'an unknown article');
select is(pg_temp.slugs(public.help_articles(p_topic => 'support')), array['get-help-from-support'],
  'the articles for a topic, for help links in the app');
select throws_ok($$select public.help_articles(p_topic => 'Not a key')$$, '22023',
  'topic: use a topic key such as appointments', 'topics are keys');
select is(pg_temp.questions(public.help_faqs(p_topic => 'support')), array['How quickly does support reply?'],
  'the questions for a topic');
select is(cardinality(pg_temp.questions(public.help_faqs())), 5, 'every published question');

-- ── Search ─────────────────────────────────────────────────────────────────
select is((pg_temp.slugs(public.help_articles(p_query => 'two-step sign in')))[1], 'two-step-sign-in',
  'search finds the best match first');
select is(pg_temp.slugs(public.help_articles(p_query => 'invoices reminders')), array['set-up-your-business'],
  'in the body too');
select is(pg_temp.slugs(public.help_articles(p_query => 'boo')), array['book-an-appointment', 'online-booking'],
  'and part of a word in a title');
select is(pg_temp.slugs(public.help_articles(p_query => '100%_')), '{}', 'wildcards are taken as they are');
select is(pg_temp.questions(public.help_faqs(p_query => 'trial ends')), array['What happens when my free trial ends?'],
  'search finds questions');
select throws_ok($$select public.help_articles(p_query => 'x')$$, '22023', 'q: search with 2 to 100 characters',
  'a search has at least 2 characters');
select throws_ok($$select public.help_faqs(p_limit => 0)$$, '22023', 'limit: use 1 to 100', 'and a sane limit');
select is(public.help_articles(p_query => '   '), public.help_articles(), 'a blank search is no search');
reset role;

-- ── Managing it ────────────────────────────────────────────────────────────
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009502', 'aal2'); end $$;
select throws_ok($$select public.admin_list_help()$$, '42501', null, 'only platform admins manage it');
select throws_ok($$select public.admin_save_help_category('{"slug": "x-y", "name": "XY"}')$$, '42501', null,
  'nor add to it');
reset role;
do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009501', 'aal1'); end $$;
select throws_ok($$select public.admin_list_help()$$, '42501', null, 'with MFA');
reset role;
do $$ begin perform pg_temp.anon(); end $$;
select throws_ok($$select public.admin_list_help()$$, '42501', null, 'never signed out');
reset role;

do $$ begin perform pg_temp.as_admin(); end $$;
select throws_ok($$select public.admin_save_help_category('{"slug": "Bad Slug", "name": "Reports"}')$$,
  '22023', 'slug: use lowercase letters, digits and single hyphens', 'an address of lowercase words');
select throws_ok($$select public.admin_save_help_category('{"slug": "billing", "name": "Money"}')$$,
  '22023', 'slug: another category uses this address', 'one category an address');
select throws_ok($$select public.admin_save_help_category('{"slug": "reports", "name": "Reports", "colour": 1}')$$,
  '22023', null, 'nothing else');
insert into ids values ('reports', public.admin_save_help_category(
  '{"slug": "reports", "name": "Reports", "description": "  Sales and more.  ", "sort": 50}'));

select throws_ok($$select public.admin_save_help_article(jsonb_build_object('category_id', gen_random_uuid(),
  'slug', 'daily-sales', 'title', 'Daily sales', 'body', 'x'))$$, '22023', 'category_id: choose a category',
  'an article is in a category');
select throws_ok($$select public.admin_save_help_article(jsonb_build_object('category_id', pg_temp.id('reports'),
  'slug', 'daily-sales', 'title', 'Daily sales', 'body', 'x', 'topics', '["Bad Topic"]'::jsonb))$$, '22023',
  'topics: use lowercase keys such as appointments or settings.users', 'topics are keys');
select throws_ok($$select public.admin_save_help_article(jsonb_build_object('category_id', pg_temp.id('reports'),
  'slug', 'daily-sales', 'title', 'Daily sales', 'body', '  '))$$, '22023', 'body: write the article',
  'and has a body');
insert into ids values ('sales', public.admin_save_help_article(jsonb_build_object(
  'category_id', pg_temp.id('reports'), 'slug', 'daily-sales', 'title', 'Read the daily sales report',
  'body', E'# Sales\n\nThe **totals** for each day.', 'topics', '["reports", " Reports ", "reports.sales"]'::jsonb)));
select is(public.admin_help_article(pg_temp.id('sales')) - 'id' - 'category_id' - 'updated_at' - 'category',
  '{"slug": "daily-sales", "title": "Read the daily sales report", "summary": null, "status": "draft",
    "topics": ["reports", "reports.sales"], "sort": 0, "published_at": null,
    "body": "# Sales\n\nThe **totals** for each day."}', 'a draft, its topics tidied');
reset role;

do $$ begin perform pg_temp.anon(); end $$;
select throws_ok($$select public.help_article('daily-sales')$$, 'P0002', 'article not found', 'drafts are hidden');
select ok(not public.help_categories() @> '[{"slug": "reports"}]', 'and so is a category with nothing published');
reset role;

do $$ begin perform pg_temp.as_admin(); end $$;
select public.admin_save_help_article(public.admin_help_article(pg_temp.id('sales'))
  - 'id' - 'updated_at' - 'category' - 'published_at' || '{"status": "published"}', pg_temp.id('sales'));
select ok((public.admin_help_article(pg_temp.id('sales')) ->> 'published_at') is not null, 'publishing dates it');
select set_config('test.published_at', public.admin_help_article(pg_temp.id('sales')) ->> 'published_at', true);
select public.admin_save_help_article(public.admin_help_article(pg_temp.id('sales'))
  - 'id' - 'updated_at' - 'category' - 'published_at' || '{"status": "draft"}', pg_temp.id('sales'));
select public.admin_save_help_article(public.admin_help_article(pg_temp.id('sales'))
  - 'id' - 'updated_at' - 'category' - 'published_at' || '{"status": "published"}', pg_temp.id('sales'));
select is(public.admin_help_article(pg_temp.id('sales')) ->> 'published_at', current_setting('test.published_at'),
  'and keeps the first date');
select throws_ok($$select public.admin_save_help_article(jsonb_build_object('category_id', pg_temp.id('reports'),
  'slug', 'daily-sales', 'title', 'Again', 'body', 'x'))$$, '22023', 'slug: another article uses this address',
  'one article an address');

select throws_ok($$select public.admin_save_faq('{"question": "Why?", "answer": "x"}')$$, '22023',
  'question: use 5 to 300 characters', 'a question is a sentence');
insert into ids values ('faq', public.admin_save_faq(jsonb_build_object('category_id', pg_temp.id('reports'),
  'question', 'Can I export a report?', 'answer', 'Yes, as CSV.', 'status', 'published', 'topics', '["reports"]'::jsonb)));
insert into ids values ('draft', public.admin_save_faq('{"question": "Not ready yet?", "answer": "No."}'));
select is((select array_agg(f ->> 'question' order by f ->> 'question')
           from jsonb_array_elements(public.admin_list_help() -> 'faqs') f
           where f ->> 'status' = 'draft'), array['Not ready yet?'], 'support sees drafts');
reset role;

do $$ begin perform pg_temp.login('00000000-0000-0000-0000-000000009502'); end $$;
select is(pg_temp.slugs(public.help_articles(p_topic => 'reports')), array['daily-sales'],
  'once published, anyone signed in reads it too');
select is(pg_temp.questions(public.help_faqs(p_category => 'reports')), array['Can I export a report?'],
  'and its questions, never the drafts');
select ok(public.help_categories() @> '[{"slug": "reports", "article_count": 1}]', 'its category shows');
reset role;

do $$ begin perform pg_temp.as_admin(); end $$;
select throws_ok($$select public.admin_delete_help_category(pg_temp.id('reports'))$$, 'MZ032',
  'this category has articles: move or delete them first', 'a category with articles stays');
select public.admin_delete_help_article(pg_temp.id('sales'));
select public.admin_delete_help_category(pg_temp.id('reports'));
select is(public.admin_list_help() -> 'faqs' @> jsonb_build_array(jsonb_build_object(
  'id', pg_temp.id('faq'), 'category', null, 'category_id', null)), true,
  'its questions stay, without a category');
select throws_ok($$select public.admin_delete_faq(gen_random_uuid())$$, 'P0002', 'question not found',
  'deleting what isn''t there');
reset role;

select is((select array_agg(action order by action) from audit.logs
           where action like 'help.%' and actor_type = 'platform_admin'),
  array['help.article_created', 'help.article_deleted', 'help.article_updated', 'help.article_updated',
        'help.article_updated', 'help.category_created', 'help.category_deleted', 'help.faq_created',
        'help.faq_created'], 'every change is audited');

select * from finish();
rollback;
