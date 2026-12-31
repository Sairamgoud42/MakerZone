# Deploying

How MakerZone reaches staging and production, how to release, and how to roll back (requirements §21).

**Status (2026-12-10):** the release pipeline is in the repo, but nothing has been released with it yet. There is no production project. The decisions under [Before the first release](#before-the-first-release) are open, and they need the owner's accounts.

What runs today: Vercel's Git integration deploys every merge to `main`, on a Vercel project that uses the **dev** database. That is a demo, not production, and it must hold no real customer data.

## Environments

| Environment | App                              | Database                          | How changes arrive                                                            | Data      |
| ----------- | -------------------------------- | --------------------------------- | ----------------------------------------------------------------------------- | --------- |
| Local       | `pnpm dev`                       | Cloud **dev** project             | `pnpm db:push` by hand after pulling migrations                               | Synthetic |
| CI          | GitHub Actions                   | Local Supabase stack per job      | Every PR and push (`ci.yml`)                                                  | Fixtures  |
| Preview     | Vercel, one per PR               | Staging project (until then: dev) | Vercel's Git integration                                                      | Synthetic |
| Staging     | Vercel, from `main`              | Staging project                   | **Staging** workflow: migrations after each push to `main`, then a smoke test | Synthetic |
| Production  | Vercel, `app.<domain>` and sites | Production project, Mumbai        | **Release** workflow, run by hand                                             | Real      |

Previews use the staging database, which only gets a PR's migrations once it is merged. A preview of a PR with new migrations therefore fails on the new parts until then. The dev project works the same way: after a merge that adds migrations, run `pnpm db:push`, or pages fail with "Something went wrong".

## Before the first release

The [launch checklist](launch-checklist.md) is the go/no-go list around these steps: the security, legal and CA reviews, content and people.

These are the owner's decisions. The facts were checked against the vendors' pages on 2026-12-10.

| Decision              | Options and costs                                                                                                                                                                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel plan           | **Pro**, $20/month, including one seat and $20 of usage. Vercel's Terms (§4): "You shall only use the Services under a Hobby plan for your personal or non-commercial use." Pro also allows crons every minute (Hobby: once a day), spend alerts, and unlimited custom domains per project (Hobby: 50). |
| Production database   | Supabase **Pro**, $25/month, which includes the smallest compute size (Micro), in **Mumbai** (`ap-south-1`). The region cannot be changed later.                                                                                                                                                        |
| Backups               | Daily backups come with Pro: kept 7 days, so up to 24 hours can be lost. **PITR** (7 days) costs about $100/month more and loses about 2 minutes at worst. The [backup runbook](backup-restore.md)'s target (RPO ≤ 5 minutes) needs PITR.                                                               |
| Staging               | A second free Supabase project. The free plan allows 2 active projects and pauses a free project after a week without activity. Or no staging: previews keep using the dev project.                                                                                                                     |
| Domain                | The platform domain, with `app.`, `admin.` and a wildcard `*.` for business sites. A wildcard on Vercel needs Vercel's nameservers, or `_acme-challenge` delegated to Vercel.                                                                                                                           |
| Notification schedule | At least every 5 minutes. Either a Vercel Cron job (`crons` in `vercel.json`, Pro), or Supabase `pg_cron` + `pg_net`. See the [monitoring runbook](monitoring.md#setup).                                                                                                                                |
| Email, errors         | Resend with the sending domain verified. Sentry's free plan ([monitoring runbook](monitoring.md#setup)).                                                                                                                                                                                                |
| Legal texts           | The Terms of Service, the Privacy Policy and the business privacy notice are plain-English drafts (Task 12.8). A lawyer reviews them; then they are published as a new version, and the grievance officer and email are set in Super Admin → Settings.                                                  |

## First release

In this order. Each step is done once.

1. **Supabase production project:**
   - Create it in Mumbai on Pro. Turn on PITR if you chose it.
   - Keep the database password in a password manager.
   - Only the owner has the Owner role ([backup runbook](backup-restore.md#what-is-backed-up)).
2. **Supabase settings:** follow the README ("Authentication", Supabase dashboard settings) and [security checklist → Before production](../security-checklist.md#before-production):
   - URL configuration, with the Site URL = the app URL;
   - password policy;
   - email confirmation;
   - custom SMTP through Resend (without it, Supabase sends only a few emails an hour);
   - once the app is deployed, the [Send Email Hook](#branded-auth-emails-send-email-hook), so auth emails come from businesses to their teams;
   - TOTP MFA;
   - the rate limits.
3. **Vercel:**
   - **Pro.**
   - Production environment variables:
     - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (the production project);
     - `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_PLATFORM_DOMAIN`;
     - `NEXT_PUBLIC_SENTRY_DSN`, plus the Sentry build variables from the README;
     - `RESEND_API_KEY`, `EMAIL_FROM`, `CRON_SECRET` (at least 16 random characters);
     - `TURNSTILE_SECRET_KEY`: the booking portal's CAPTCHA. In Cloudflare → Turnstile, add a widget (managed) for the platform domain and copy its secret key, and its site key into `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (set both, or the portal shows no CAPTCHA while the server asks for one). Businesses' custom domains must be added to the widget too; check how many hostnames your Turnstile plan allows before custom domains go live.
   - Domains: `app.<domain>`, `admin.<domain>` and `*.<domain>`.
   - Before businesses add their own domains (Task 12.4): `DOMAINS_VERCEL_TOKEN`, a Vercel access token scoped to the team that owns the production project, and `DOMAINS_VERCEL_PROJECT_ID`, that project's id (`prj_…`); for a team project also `DOMAINS_VERCEL_TEAM_ID` (`team_…`). The app adds and removes businesses' domains on the project with them. Without them, domains are verified but wait to be connected. Once set, add a test domain you control on staging (its own project and token) and check it reaches **Working**: the TXT record, the CNAME Vercel recommends, then HTTPS. Pro allows unlimited custom domains per project.
   - The Release workflow refuses to run until every one of these variables is set.
   - Once the app is out, for the [Send Email Hook](#branded-auth-emails-send-email-hook): `SUPABASE_AUTH_EMAIL_HOOK_SECRET` (optional; the release doesn't check it).
   - Not needed until businesses pay for themselves (Phase 9; until then Super Admin assigns plans): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`. In Razorpay (after its KYC), use the live key pair, and add a webhook to `https://app.<domain>/api/webhooks/razorpay` with a secret of your own and the subscription and payment events. The app acts on `subscription.charged`, `authenticated`, `pending`, `halted`, `cancelled` and `completed`; the rest are stored and ignored. Previews and staging use the test-mode pair and a test-mode webhook.
     - The Content-Security-Policy allows Razorpay Checkout everywhere (Task 10.6: customers pay booking deposits into businesses' own Razorpay accounts, whether or not the platform's keys are set).
     - Before going live, pay once in test mode on staging from **Settings → Subscription**, with the browser console open. Check that the CSP blocks nothing, that the webhook arrives (`webhook_events` row `processed`), and that the plan shows as active. Razorpay doesn't publish the origins Checkout needs, so this is the check.
     - Plan changes (Task 9.4) rely on Razorpay behaviour its docs leave open. Check them once in test mode on staging, then after any Razorpay API change:
       - **Upgrade:** on a paid plan, choose a higher one and pay. The plan changes at once, the old Razorpay subscription is cancelled, and a refund for the unused days appears on the old payment (`subscription_refunds` row `processed`).
       - **Scheduled change:** choose a lower plan and authorise it. A `subscription.authenticated` event arrives (`webhook_events` row `processed`, not `ignored`), the old subscription shows "cancel at cycle end" in the Razorpay dashboard, and the new one shows its start date. Note what Razorpay charged to authorise (it should refund it).
       - **Cancel:** cancel the plan. The Razorpay subscription shows "cancel at cycle end". Cancel it again from the app: it must not fail.
     - **Reconciliation (Task 9.6):** check once in test mode on staging that a missed webhook is caught. Point the test-mode webhook at a wrong URL in Razorpay, pay for a plan, then call the lifecycle job by hand after 15 minutes. Its answer shows `reconciliation.payments: 1`, the plan is active and the invoice issued. Then point the webhook back. This also checks that Razorpay pages `GET /invoices?subscription_id=` with `count` and `skip`, which its docs don't say.
     - **Usage alerts (Task 9.7):** once on staging, give a test business a low customers limit: **Super Admin → Businesses →** the business **→ Modules and usage**, override Customers (for example warning 1, limit 2) and add two customers. The workspace shows the banner at once. Call the lifecycle job by hand: its answer shows `usageAlerts.notified` of at least 1, and the owner gets the "reached its MakerZone plan limit" email. Remove the override afterwards.
     - **GST invoices (Task 9.5):** before the first live payment, set the platform's details in **Super Admin → Settings**: legal name, GSTIN, registered address, and the SAC code your CA confirms. No invoice is issued without all four (payments wait, and the lifecycle job logs "subscription invoices wait for the platform's billing details"). After the test-mode payment on staging, open its invoice from **Settings → Subscription** and have your CA check it once; after the upgrade, its credit note too.
4. **The schedules** you chose (see the monitoring runbook), each calling with `CRON_SECRET`:
   - `/api/internal/notifications/dispatch`, at least every 5 minutes;
   - `/api/internal/bookings/deposits`, every 5 minutes: asks businesses' Razorpay accounts about booking deposits. It records payments a customer made and then closed the page, cancels bookings whose deposit wasn't paid within 15 minutes (freeing the time), and refunds payments that came too late. Before the first business takes deposits, book once on staging with a test-mode key pair (**Settings → Online payments**), pay in Checkout with the browser console open, and check the CSP blocks nothing and the booking shows "Deposit paid";
   - `/api/internal/data-exports/run`, every 5 minutes: writes the data exports owners asked for (**Settings → Your data**) as ZIP files, about 200 seconds of work a run, and deletes those past their 7 days (the README's Data export section). The route asks for up to 300 seconds (`maxDuration`); the plan must allow it. Once on staging, export a test business and open the ZIP;
   - `/api/internal/account-deletions/run`, hourly: deletes the businesses whose owners asked for it 30 days earlier (**Settings → Your data → Delete this business**), about 200 seconds of work a run, reminds their owners 3 days before, and after 8 years removes the invoices and payments kept for tax (the README's Account deletion section). The route asks for up to 300 seconds (`maxDuration`). Once on staging, delete a test business: ask, then set its `scheduled_for` in the past with the service role and call the route by hand; the business's page in Super Admin shows each step;
   - `/api/internal/domains/check`, every 10 minutes: looks for new custom domains' TXT records, connects verified ones to Vercel, waits for their DNS and certificate, re-checks working ones every 6 hours and takes removed ones off Vercel (the README's Custom domains section);
   - `/api/internal/crm/reminders`, hourly: queues the birthday, anniversary and re-visit messages of the businesses that send them, once a day each from its send hour (the README's Birthdays and reminders section);
   - `/api/internal/subscriptions/lifecycle`, hourly: ends trials, moves unpaid subscriptions through grace, read-only and suspended, and sends trial and renewal reminders. Then it asks Razorpay what webhooks were missed and applies them (each Razorpay subscription about once a day, see the README's reconciliation section). It tells Razorpay what plan changes still owe it (renewals to stop and upgrade credits to refund), and issues the GST invoices and credit notes still owed. Last, it tells owners whose business reached a plan's warning level or limit, at most once a week per limit (the README's usage alerts section).
5. **GitHub → Settings → Environments → `production`:**
   - secrets:
     - `PRODUCTION_DB_URL` (the session pooler URL with the password);
     - `VERCEL_TOKEN`;
     - `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` (from `.vercel/project.json` after `vercel link`);
   - variable: `PRODUCTION_URL` (for example `https://app.<domain>`).
6. **Release** (below). The first release applies every migration. The platform catalogue (modules, plans, permissions) is part of the migrations.
7. **The first Super Admin:**
   1. Sign up on the app.
   2. Put the production `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY` in a file outside the repo.
   3. Run:

      ```sh
      node --env-file=<that file> --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/grant-platform-admin.mts you@example.com
      ```

   4. Delete the file.
8. **Only the Release workflow deploys production from now on.** Add this to `vercel.json` in a PR, so merging no longer deploys production by itself:

   ```json
   "git": { "deploymentEnabled": { "main": false } }
   ```

9. **Monitoring and backups:**
   - the [monitoring setup](monitoring.md#setup);
   - [before claiming backups](backup-restore.md#before-claiming-backups), with the first restore drill;
   - one [key rotation](key-rotation.md) tested.
10. **An end-to-end check by hand:**
    1. Sign up a test business.
    2. Book an appointment and bill it.
    3. Confirm the emails arrive.
    4. Close the test business in Super Admin.

## Branded auth emails (Send Email Hook)

Task 12.5. Supabase hands each auth email (sign-up, password reset, email change, security notices) to the app, which sends it through Resend: in a business's branding when it goes to that business's team, else MakerZone's. Until this is on, Supabase sends its own emails, unbranded. Once per Supabase project (production, then staging with its own secret):

1. Deploy a release with Task 12.5 first: the hook's URL must answer before Supabase calls it.
2. Supabase dashboard → **Authentication → Hooks → Send Email** → **HTTPS**:
   - URL: `https://app.<domain>/api/hooks/auth/send-email`;
   - **Generate secret**, and copy it (`v1,whsec_…`).
3. Vercel → production environment variables: `SUPABASE_AUTH_EMAIL_HOOK_SECRET` = that secret. Redeploy (the release workflow, or Vercel's redeploy of the current production deployment).
4. Turn the hook on in Supabase.
5. Check: on `app.<domain>/login?business=<a test business's slug>`, **Forgot password?** with the owner's address. The email comes from the business's sender name with its logo; the link signs in and opens **Choose a new password**. The same with an address outside the business comes as MakerZone's. Vercel's logs show "auth email sent" with `branded`.

- **While it is on,** Supabase's SMTP settings are not used: Resend (`RESEND_API_KEY`, `EMAIL_FROM`) sends every auth email. Supabase's email rate limit still applies.
- **If the app is down,** auth emails fail (Supabase gives the hook 5 seconds and doesn't retry a 500). To fall back, turn the hook off in Supabase: its own SMTP sends again at once.
- **Rotating the secret:** generate a new one in Supabase, set `SUPABASE_AUTH_EMAIL_HOOK_SECRET` to `<new>|<old>` and redeploy, save the new one in Supabase, then drop the old one from the variable.

## Releasing

Run **Actions → Release → Run workflow** on `main`, after the merge's CI is green. Running it is the approval. It stops at the first failure:

1. It checks that CI passed for the commit, and that Vercel has every production variable.
2. Vercel builds the release without giving it the domain. If the build fails, nothing has changed.
3. **Checkpoint:** the job summary records the time (the PITR restore point) and the migrations about to run.
4. The migrations are applied (`supabase db push`).
5. The release gets the production domain (`vercel promote`).
6. Smoke test (`scripts/deploy/smoke.sh`):
   - `/api/health` reports the new commit;
   - `/api/health/ready` answers 200;
   - `/login` renders.

**Migrations must work with the release before them.** The previous release keeps serving while they run, and it serves again if the app is rolled back. So change the schema in steps (expand → migrate → contract, §21.3):

1. Add the new column or table.
2. Backfill it.
3. Release code that uses it.
4. Drop the old one in a **later** release.

Never rename or drop something in the same release that stops using it. Before a risky data migration, also take a logical backup (`scripts/backup/backup.sh`, [backup runbook](backup-restore.md)).

## Rolling back

- **The app:** Vercel → Deployments → Instant Rollback to the previous production deployment. The migrations stay, which is safe because they are backward compatible.
- **A bad migration or bad data:** fix forward with a new migration and a release.
- **Last resort:** PITR to the restore point in the release's job summary ([backup runbook → PITR in place](backup-restore.md#pitr-in-place)). Everything after that point is lost.
- **A risky feature:** turn it off with its feature flag (Super Admin → Flags), without a release.

## Staging

To turn it on:

1. Create the staging Supabase project and apply the same dashboard settings as production.
2. In Vercel, point the **Preview** environment variables at it.
3. GitHub → Settings → Environments → `staging`: add the secret `STAGING_DB_URL`, and optionally the variable `STAGING_URL` for the smoke test.
4. Set the repository variable `STAGING_ENABLED` to `true`.

From then on, the **Staging** workflow applies the migrations after every push to `main`. If `STAGING_URL` is set, it then waits up to 15 minutes for the staging app to report the commit and smoke tests it. A staging app that follows `main` needs a Vercel custom environment (Pro).
