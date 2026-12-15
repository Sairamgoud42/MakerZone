# Key rotation

How to replace each secret MakerZone uses without downtime (requirements §26.1, Secrets). Test one rotation before go-live, and log it below.

**When to rotate:**

- at once, if a secret has leaked or may have (a commit, a screenshot, a log, a lost laptop);
- when someone who had it leaves;
- otherwise once a year.

## The usual order

1. **Create** the new secret next to the old one.
2. **Put it everywhere** it is used (the table below).
3. **Redeploy.** Vercel applies changed variables only to new deployments: Deployments → the current production deployment → Redeploy. Run the Release workflow if a release is due anyway.
4. **Check:**
   - Run `bash scripts/deploy/smoke.sh https://app.<domain>`.
   - Try what the secret is for (the table's last column).
5. **Revoke** the old secret.

**After a leak, revoke first** when the secret is dangerous (the Supabase secret key, the database password, the Vercel token). That briefly breaks what uses it; then go through steps 1–4.

## Secrets

| Secret                                         | Lives in                                                                                                               | Replace it                                                                                                                                                                        | Check with                                                                                                                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SUPABASE_SECRET_KEY` (`sb_secret_…`)          | Vercel (Production, Preview), `.env.local` for dev                                                                     | Supabase → Settings → API Keys: create a secret key. Once nothing uses the old one, delete it. Deleting can't be undone                                                           | `/api/health/ready` 200; sign in; open Super Admin                                                                                                                  |
| Database password (`postgres`)                 | GitHub secrets `PRODUCTION_DB_URL`, `STAGING_DB_URL`, `RESTORE_DRILL_*`; your password manager. The app doesn't use it | Supabase → Database settings → reset the password (no downtime; Supabase's own services follow). Update each GitHub secret                                                        | Run the Release workflow's migration step, or `supabase migration list`                                                                                             |
| `RESEND_API_KEY`                               | Vercel                                                                                                                 | Resend → API Keys: create one, then remove the old one                                                                                                                            | Send an invitation; it arrives                                                                                                                                      |
| `CRON_SECRET`                                  | Vercel, and the scheduler: Vercel Cron reads the variable itself; a `pg_cron` job has its own copy (Vault)             | Generate 32+ random characters. Set it in Vercel and redeploy, then update the `pg_cron` copy. Runs in between answer 404 and are retried by the next one                         | The Sentry cron monitor `notifications-dispatch` checks in; or run the dispatcher by hand ([monitoring runbook](monitoring.md#readiness-is-failing-uptime-monitor)) |
| `TURNSTILE_SECRET_KEY`                         | Vercel                                                                                                                 | Cloudflare → Turnstile → the widget → rotate the secret key; set the new one in Vercel and redeploy (the site key, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, stays the same)              | Book on a business's site; the booking goes through                                                                                                                 |
| `RAZORPAY_KEY_SECRET` (with `RAZORPAY_KEY_ID`) | Vercel                                                                                                                 | Razorpay → Account & Settings → API Keys → regenerate: Razorpay shows a new id and secret and the old pair stops working, so set both in Vercel and redeploy straight away        | A business opens the payment page                                                                                                                                   |
| `RAZORPAY_WEBHOOK_SECRET`                      | Vercel, and the webhook in Razorpay                                                                                    | Razorpay → Webhooks → the webhook → edit: set a new secret, then the same value in Vercel and redeploy. Deliveries in between answer 401 and Razorpay retries them (for 24 hours) | Razorpay → Webhooks shows deliveries succeeding; `webhook_events` gets new rows                                                                                     |
| `SENTRY_AUTH_TOKEN` (build only)               | Vercel                                                                                                                 | Sentry → Settings → Auth Tokens: create an org token with source-map upload rights, then revoke the old one                                                                       | The next build uploads source maps (build log)                                                                                                                      |
| `VERCEL_TOKEN`                                 | GitHub environment `production`                                                                                        | Vercel → Account Settings → Tokens: create one, update the GitHub secret, delete the old one                                                                                      | The next Release run                                                                                                                                                |

**Not secret, but replaceable if abused:**

- **`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`:** browsers have it by design. RLS and the database grants protect the data, not this key.
- **`NEXT_PUBLIC_SENTRY_DSN`:** in the browser bundle too. If someone floods it with events, create a new client key in Sentry (Project → Client Keys), switch to it, and disable the old one.

## Rotation log

| Date | Secret | Why | Done by |
| ---- | ------ | --- | ------- |
|      |        |     |         |
