# Monitoring and alerts

What tells us MakerZone is broken, how each signal reaches someone, and what to do when it does (requirements §8.O, NFR-11).

**Status (2026-12-10):** the code side is in place: health and readiness endpoints, errors to Sentry, and a Sentry cron monitor on the notification dispatcher. **No alert reaches anyone yet.** That needs a Sentry account, a production deployment and a notification schedule. Until every step under [Setup](#setup) is done, do not claim the app is monitored.

## What is watched

| Signal                                                          | Comes from                                                                                                                  | Alert                                                                                             |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Server errors                                                   | Every `logger.error` line goes to Sentry: 5xx from `route()` and `runAction()`, and the list in [Error lines](#error-lines) | Sentry issue alert: new issue, and an issue seen 50+ times in an hour                             |
| Browser errors                                                  | Sentry in the browser, `global-error.tsx`                                                                                   | Same                                                                                              |
| Site down, database down, notifications 15+ minutes late        | `GET /api/health/ready` answers 503 ([Health endpoints](#health-endpoints))                                                 | Sentry uptime monitor, every minute; an issue after 3 failures in a row                           |
| Notification schedule stopped, or a run failed or hung          | Sentry cron monitor `notifications-dispatch`: each production run checks in                                                 | Sentry opens an issue when no run checks in for 5 + 5 minutes, or a run fails or passes 5 minutes |
| Slow API routes (p95 per route)                                 | Sentry tracing: every request outside production, 10% in production                                                         | None. [Weekly review](#weekly-review)                                                             |
| Database load (CPU, memory, connections, disk) and slow queries | Supabase dashboard: Reports, and Query Performance                                                                          | None. Supabase has no built-in alerts. [Weekly review](#weekly-review)                            |
| Queue backlog, dead notifications (24 h)                        | Super Admin dashboard, "System health"                                                                                      | None; readiness covers the backlog                                                                |
| Spend                                                           | Vercel spend management (Pro), Supabase usage page                                                                          | Vercel budget notifications at 50%, 75%, 100% (Pro only)                                          |

Every request is also logged as one JSON line (`request_id`, `route`, `method`, `status`, `duration_ms`, `tenant_id`, `user_id`) in Vercel's logs. See "API errors & logging" in the README.

### Not watched yet

- **Failed payments and webhooks.** They arrive with Razorpay (Phase 10). Add their alerts with the webhook endpoint.
- **Domain and SSL expiry or verification failures.** They arrive with custom domains (CR).
- **Database CPU and connection alerts.** Supabase only has charts. Its Metrics API (Prometheus format, beta) can feed an external tool such as Grafana Cloud. Add this if the weekly review shows pressure.
- **Outbox events.** Provisioning writes a `tenant.provisioned` event for each new business, but nothing processes them yet. The dashboard's "outbox pending" count therefore grows with every sign-up and means nothing for now. Readiness ignores it.

## Health endpoints

Both are public, uncached, and skipped by the proxy.

- **`GET /api/health`** (liveness) checks that the app runs. It does not touch the database. It returns `{ status: "ok", environment, version, time }`, where `version` is the commit.
- **`GET /api/health/ready`** (readiness) returns 200 only when every check is `ok`, and 503 otherwise:

| Check           | `ok` when                                                                                   | Otherwise                                            |
| --------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `database`      | A query answers within 5 seconds                                                            | `fail` (and `notifications` is `unknown`)            |
| `notifications` | No notification is still queued 15 minutes after its send time (retries wait in the future) | `delayed`: the schedule stopped, or sending is stuck |

```json
{ "status": "fail", "checks": { "database": "ok", "notifications": "delayed" } }
```

The body holds no counts, because anyone can call it. The counts are in the log line (`readiness: notifications delayed`, with `late_notifications`) and on the Super Admin dashboard.

## Error lines

`error` means someone should look. Each error line goes to Sentry with these tags:

- `log`: the message;
- `request_id`, `route` (or the action name) and `method`;
- `tenant_id`;
- `error_code`, if the line has one.

The user ID is never sent to Sentry. Failures that fix themselves log at `warn` instead, for example a notification that will be retried.

| `log` tag                      | Meaning                                                               |
| ------------------------------ | --------------------------------------------------------------------- |
| `request failed`               | An API route threw something unexpected (the user got a 500)          |
| `action failed`                | The same for a form (Server Action)                                   |
| `notification dead`            | A notification gave up: max attempts, or no template or address       |
| `fail_notification failed`     | The dispatcher could not even record a failure (database trouble)     |
| `notification dispatch failed` | The dispatch right after a request failed. The schedule will retry it |
| `invitation email not sent`    | The invitation exists but its email did not go out                    |
| `hostname lookup failed`       | The proxy could not resolve a business's hostname (database trouble)  |
| `bill saved, payment failed`   | The invoice was created but its payment was not recorded              |

## Setup

Do these once production exists. Each is a dashboard step, not code. The Sentry project and its environment variables are in the README ("CI, deployment & monitoring", step 3).

1. **Sentry alert rules** (Alerts → create an issue alert, email). Issue alerts are on every plan, including the free one. The free plan has 1 user and email only; Slack needs the Team plan.
   - A new issue is created. Sentry offers this when the project is made: keep it.
   - An issue is seen more than 50 times in one hour (error spike).
2. **Uptime monitor** (Sentry → Uptime). Monitor `https://<platform domain>/api/health/ready` every minute and keep the default tolerance (3 failures in a row). The free plan includes one uptime monitor. Check that an alert rule emails you for its downtime issues.
   - Optional: a second watcher outside Sentry, so a Sentry outage cannot hide ours. UptimeRobot's free plan allows commercial use (5-minute checks). Point it at `/api/health`.
3. **Notification schedule.** Something must call `GET /api/internal/notifications/dispatch` with `Authorization: Bearer $CRON_SECRET` **at least every 5 minutes**. Vercel Cron on Hobby runs at most once a day, so use either:
   - Vercel Pro (every minute), or
   - Supabase `pg_cron` + `pg_net`.

   This is decided with the production deploy. After the first production run, Sentry shows the cron monitor `notifications-dispatch` (the free plan includes one). Add an issue alert for it: tag `monitor.slug` equals `notifications-dispatch`, email.

   **Subscription lifecycle schedule.** The same scheduler calls `GET /api/internal/subscriptions/lifecycle`, with the same header, **hourly**. It has no cron monitor, because the free plan's one is the dispatch's. A failed run is still a `request failed` issue. A missed run delays reminders and status emails, but not access: access already applies the end dates. On a paid Sentry plan, add a monitor the way the dispatch route does.

   **Booking deposit schedule (Task 10.6).** The same scheduler calls `GET /api/internal/bookings/deposits`, with the same header, **every 5 minutes**. No cron monitor either. A missed run leaves unpaid bookings holding their time longer, and late payments unrefunded until the next run. A customer's own check after paying doesn't wait for it. Logs: `deposit check run` (counts), `deposit not checked` (warning, retried next run).

   **Data export schedule (Task 12.6).** The same scheduler calls `GET /api/internal/data-exports/run`, with the same header, **every 5 minutes**. No cron monitor. A missed run only delays exports (asking for one starts a short run at once, which finishes a small business's). Logs: `data export run` (counts), `data export run failed` (warning: tried again in 2 minutes, from its last part; after 3 failed runs the owner is told it failed), `data export files not deleted` (error: delete the listed paths in the `data-exports` bucket by hand). An export stuck as "Being prepared" for long: look for those warnings with its `data_request_id`.

   **Account deletion schedule (Task 12.7).** The same scheduler calls `GET /api/internal/account-deletions/run`, with the same header, **hourly**. No cron monitor. A missed run only delays deletions and reminders by an hour. Logs: `account deletion scheduled` and `account deleted` (info), `account deletion run` (counts), `plan not cancelled with the account deletion` (warning: the job asks the provider again on the day), `account deletion email not sent` (warning), `account deletion step failed` (error: tried again in 15 minutes from where it got to). A deletion that keeps failing: open the business in **Super Admin → Businesses**: its Account deletion panel shows the stage, attempts and last error, and the history of every step. While waiting for a payment provider to stop a plan, the last error says so; after a day the job goes on and records it.

   **Custom domain schedule (Task 12.4).** The same scheduler calls `GET /api/internal/domains/check`, with the same header, **every 10 minutes**. No cron monitor. A missed run only delays new domains and re-checks; working domains keep working, and **Check now** runs a check at once. Logs: `domain check run` (counts), `domain not checked` (warning: the domain is tried again after 10 minutes), `vercel domain call failed` (warning: Vercel answered in a way the app didn't expect; the owner sees "We couldn't reach the hosting provider"). Domains failing their checks are listed first under **Domains** in the admin portal.

   **Customer reminder schedule (Task 11.10).** The same scheduler calls `GET /api/internal/crm/reminders`, with the same header, **hourly**. No cron monitor. Each business is done once a day, from its send hour. A missed run delays birthday and anniversary greetings to the next run that day; after midnight, that day's are skipped. Re-visit reminders are caught up for up to 7 days. Log: `customer reminders queued` (counts).

4. **Vercel budget** (Pro): Settings → Spend Management → a budget with email notifications.
5. **Test the alerts that would fail silently.** Do it once, and again after any change to them:
   - Uptime: point the monitor at `/api/health/missing` (404) until the email arrives, then point it back.
   - Cron: pause the schedule for 15 minutes until the email arrives, then resume it.
   - Note both tests in the drill log below.

| Date | Alert tested | Email arrived after | By  |
| ---- | ------------ | ------------------- | --- |
|      |              |                     |     |

## When an alert fires

### Readiness is failing (uptime monitor)

1. Open `/api/health/ready`. The body says which check failed. If `/api/health` fails too, the app itself is down: check the deployment in Vercel, and use Instant Rollback if the last deploy caused it.
2. **`database: fail`:**
   - Check status.supabase.com and the project's dashboard: is the project paused, out of disk, or at full CPU?
   - Check that `SUPABASE_SECRET_KEY` in Vercel is still valid, for example after a key rotation.
   - The log line `readiness: database check failed` carries the error.
3. **`notifications: delayed`:**
   - Is the schedule running? Check the cron monitor in Sentry.
   - Super Admin dashboard → System health shows overdue and dead counts.
   - Logs: `notifications dispatched`, `notification will be retried`.
   - If emails fail, check Resend's status and the API key.
   - Run the dispatcher by hand. The response gives `{ claimed, sent, retrying, dead }`:

     ```sh
     curl -H "Authorization: Bearer $CRON_SECRET" https://<platform domain>/api/internal/notifications/dispatch
     ```

### The dispatch schedule missed or failed (cron monitor)

- **Missed:** nothing called the route, or the call got a 404. Causes:
  - the schedule is off;
  - the `pg_cron` job was removed;
  - `CRON_SECRET` was changed in one place but not the other.
- **Failed:** the run threw. A `request failed` issue with route `/api/internal/notifications/dispatch` has the stack.

### The subscription lifecycle failed

- A `request failed` issue with route `/api/internal/subscriptions/lifecycle` has the stack. The log line `subscription lifecycle run` gives `{ moved, reminded }` for each run that worked, `subscription reconciliation run` what the reconciliation found, and `usage alerts checked` the usage alerts raised, resolved and told.
- Once the cause is fixed, run it by hand. It catches up in one run, and running it twice is harmless:

  ```sh
  curl -H "Authorization: Bearer $CRON_SECRET" https://<platform domain>/api/internal/subscriptions/lifecycle
  ```

### A missed subscription payment (`missed subscription payment applied`)

The reconciliation found a Razorpay payment the webhook never delivered, and applied it: the business has its plan and its invoice. Someone should find out why the webhook didn't arrive:

- In Razorpay → Settings → Webhooks: is the webhook active, its URL `https://app.<domain>/api/webhooks/razorpay`, and the subscription events ticked? Razorpay disables a webhook that keeps failing.
- In the logs: `webhook signature refused` means `RAZORPAY_WEBHOOK_SECRET` doesn't match the webhook's secret. `webhook too old` means deliveries arrive late.
- `webhook_events` rows with status `failed` show events that reached the app but whose handling failed (`last_error`).
- `subscription not reconciled` warnings mean Razorpay couldn't be asked (the error says why); those checks are retried about 2 hours later.

### A Sentry issue (new, or a spike)

- The tags say where it happened: `route`, `tenant_id`, `error_code`, `log`.
- `request_id` finds the request's other log lines in Vercel.
- A user reporting an error can quote the `requestId` from the error message body.
- `notification dead`: fix the cause, for example Resend's key or domain, or a missing template. Dead notifications are not retried, so tell the business if a customer missed something important.

## Weekly review

About 10 minutes, until there are alerts for these:

- **Sentry:** unresolved issues, and the slowest routes (p95) under Performance.
- **Supabase:** Reports (CPU, memory, connections, disk) and the slowest queries under Query Performance.
- **Super Admin dashboard:** System health.
- **Vercel:** usage.
