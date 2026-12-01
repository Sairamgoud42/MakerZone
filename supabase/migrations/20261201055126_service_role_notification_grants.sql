-- Task 3.10 finding: service_role had no privileges on the notification tables.
--
-- Task 2.8 granted service_role DML on "all tables in schema public", which
-- only covers tables that existed then; 20261201042943_notifications added
-- four more. service_role (webhooks, cron, worker, support tooling: §11.2
-- rule 5) bypasses RLS but still needs table privileges. 000_rls_everywhere
-- now checks every public table, so a new table cannot miss this again.
grant select, insert, update, delete
  on public.notification_templates, public.notifications, public.notification_logs, public.in_app_notifications
  to service_role;
