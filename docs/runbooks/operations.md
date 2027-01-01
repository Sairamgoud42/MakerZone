# Operations

How MakerZone is run once businesses use it: who does what, the routine checks, incidents, and the support tasks that come up. The other runbooks have the details:

- [deploy](deploy.md): releases and rollbacks
- [monitoring](monitoring.md): what is watched, and what to do when an alert fires
- [backup and restore](backup-restore.md)
- [key rotation](key-rotation.md)
- [launch checklist](launch-checklist.md)

## People and contacts

Fill this in before launch, and keep it current.

| Role                                            | Who | How to reach them |
| ----------------------------------------------- | --- | ----------------- |
| On call (first response)                        |     |                   |
| Owner (decides on rollbacks, outages, breaches) |     |                   |
| Support (tickets, the support email)            |     |                   |
| Lawyer (breaches, legal requests)               |     |                   |
| CA (GST, invoices)                              |     |                   |

| Vendor   | For                             | Where                                                                        |
| -------- | ------------------------------- | ---------------------------------------------------------------------------- |
| Supabase | database, auth, storage         | dashboard → Support; status.supabase.com                                     |
| Vercel   | hosting, domains, cron          | dashboard → Help; vercel-status.com                                          |
| Razorpay | subscription payments, deposits | dashboard → Support                                                          |
| Resend   | email                           | resend.com/support; resend-status.com                                        |
| MSG91    | SMS                             | dashboard → Support                                                          |
| Meta     | WhatsApp                        | Business Manager → Support                                                   |
| Sentry   | errors, cron monitors           | sentry.io; status.sentry.io                                                  |
| CERT-In  | cyber incident reports          | incident@cert-in.org.in (confirm current address and form on cert-in.org.in) |

## Routine

| When                                | What                                                                                                                                                                                                                       | Where                                                    |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Daily (launch month), then weekdays | New Sentry issues; Super Admin dashboard → System health (overdue or dead notifications); open urgent tickets                                                                                                              | Sentry, admin portal                                     |
| Weekly                              | The [monitoring weekly review](monitoring.md#weekly-review). The ZAP report of Monday's scan: any new WARN, any FAIL. Dependabot PRs                                                                                       | Sentry, Supabase, GitHub Actions → "Security scan (ZAP)" |
| Monthly                             | Run the load test by hand and compare with last month's numbers (README, "Load tests"). Costs: Vercel, Supabase, Resend, MSG91, Meta. Access review: platform admins, and members of GitHub, Vercel, Supabase and Razorpay | GitHub Actions → "Load test", vendor dashboards          |
| Quarterly                           | [Restore drill](backup-restore.md#quarterly-drill), logged. Secrets due for [rotation](key-rotation.md)                                                                                                                    | GitHub Actions → "Restore drill"                         |
| Yearly                              | Penetration test. Legal texts reviewed by the lawyer (a new version if they change). CA review of platform invoices                                                                                                        |                                                          |

## Incidents

### Severity

| Level    | What it means                  | Examples                                                                                                           | Response                                                   |
| -------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| **SEV1** | Down, or data at risk          | The app or the database is down; one business sees another's data; data lost; secrets leaked; payments taken twice | At once, any hour. The owner is told.                      |
| **SEV2** | A main path is broken for many | Booking, billing or sign-in fails; emails or reminders stop; subscription payments don't apply                     | Within an hour, working hours; the evening if it's growing |
| **SEV3** | Degraded, or one business      | Slow pages, one business's custom domain, one failed export                                                        | Next working day                                           |

### Steps

1. **Acknowledge.** Say in the team's channel that you have it, and start a log with times (UTC and India). Write down what you see, what you try, and what changed.
2. **Assess.** How many businesses, and since when? Check `/api/health/ready`, Sentry, and the latest deploy in Vercel. The [monitoring runbook](monitoring.md#when-an-alert-fires) has the checks per alert.
3. **Mitigate first, then fix.**
   - A deploy caused it: **Instant Rollback** in Vercel ([deploy → Rolling back](deploy.md#rolling-back)). The migrations stay, which is safe because they are backward compatible. A bad migration is fixed forward; PITR is the last resort.
   - A feature misbehaves: turn it off with its flag in **Super Admin → Flags**, without a release.
   - A business is being abused, or is abusing: **Super Admin → Businesses → Suspend**, with a reason.
4. **Tell people.** For SEV1 and SEV2, turn on the maintenance banner (**Super Admin → Settings**; info, warning or critical). It shows on every page, the booking portal included. Email the owners of the affected businesses if they need to act, or if their customers were affected.
5. **Fix**, through a PR and the Release workflow like any change. Check that the fix works in production.
6. **Close.** Turn off the banner. Within a week for SEV1 and SEV2, write a short review: what happened, when, the impact, the cause, and what changes (a test, an alert, a check) so it doesn't happen again. Keep reviews in `docs/incidents/` (no customer data in them).

### Security incident or personal data breach

Treat a suspected breach as SEV1 until it's ruled out: one business reaching another's data, leaked keys, an account taken over, a lost laptop with a session.

1. **Contain.**
   - Leaked secret: for the dangerous ones (the Supabase secret key, the database password, the Vercel token), revoke first, then replace ([key rotation](key-rotation.md)).
   - Account taken over: ban the user for now through the Auth admin API (`updateUserById` with a `ban_duration`), which stops their sessions from refreshing; access tokens already given out last until they expire (an hour). Then reset the password with the real owner, and suspend the membership or the business if needed.
   - A code path that shows other businesses' data: turn it off (a flag, a module), or roll back.
2. **Keep the evidence.** Export the relevant logs before they expire: Vercel keeps them only briefly (hours to days, by plan), unless a log drain is set up. Also keep `audit.logs` and `audit.auth_events`, and Supabase's Auth and API logs, with what you ran and when.
3. **Work out the scope:** which businesses, which people, which data, and between when. `audit.logs` has who viewed or changed what. Every admin view of a business is recorded (`tenant.viewed`).
4. **Notify.** These deadlines are from the DPDP Rules and the CERT-In directions as we understand them. The [launch checklist](launch-checklist.md#3-legal-and-compliance-owner-you-with-a-lawyer-and-a-ca) has the lawyer confirm them, and the lawyer decides each case.
   - **CERT-In:** report the cyber incident within **6 hours** of noticing it.
   - **Data Protection Board and the affected people:** for MakerZone's own users (owners and staff), without delay, with a detailed report to the Board within **72 hours**.
   - **Businesses:** tell the affected businesses without delay, with what they need to inform their own customers. For their customers' data they decide, and MakerZone acts for them.
5. **Review** as for any SEV1, with the lawyer.

## Playbooks

Alerts (readiness, the dispatch schedule, the subscription lifecycle, missed payments, Sentry issues) are in the [monitoring runbook](monitoring.md#when-an-alert-fires). The rest:

### A schedule stopped

Each job is safe to run by hand, and catches up in one run:

```sh
curl -H "Authorization: Bearer $CRON_SECRET" https://<platform domain>/api/internal/<job>
```

| Job                       | Every  | When it stops                                                                      |
| ------------------------- | ------ | ---------------------------------------------------------------------------------- |
| `notifications/dispatch`  | 5 min  | emails, SMS and WhatsApp wait                                                      |
| `bookings/deposits`       | 5 min  | unpaid deposit bookings hold their time; late payments aren't refunded             |
| `data-exports/run`        | 5 min  | exports stay "preparing"                                                           |
| `domains/check`           | 10 min | new custom domains don't connect                                                   |
| `account-deletions/run`   | hourly | deletions due aren't done (they are a day or more late before anyone would notice) |
| `crm/reminders`           | hourly | birthday and re-visit messages aren't queued                                       |
| `subscriptions/lifecycle` | hourly | trials don't end, renewals and reconciliation wait                                 |

Check the schedule itself (Vercel Cron or `pg_cron`), and that its `CRON_SECRET` matches the app's: a wrong secret gets a 404.

### The database is slow

1. Supabase → Reports: CPU, memory, connections. Query Performance: the slowest queries.
2. A new slow query after a release: does it filter by `tenant_id` (an index starts with it, pgTAP `009`), and do its policies pass pgTAP `101_rls_performance`? Roll back if it's bad.
3. Out of connections: check for a burst in Vercel (a crawler, a loop in a client), and the Vercel Firewall rules.
4. Steady growth: a bigger compute size (Supabase → Settings → Compute), then plan the partitioning (requirements NFR-02).

### Emails, SMS or WhatsApp don't arrive

- Super Admin dashboard → System health: overdue and dead notifications.
- Email: Resend's status, the API key, the verified domain. Auth emails go through the Send Email Hook: check `SUPABASE_AUTH_EMAIL_HOOK_SECRET` matches in both places.
- SMS: the DLT template registration and the MSG91 balance. WhatsApp: the template's approval in Meta. Delivery reports arrive at `/api/webhooks/sms` and `/api/webhooks/whatsapp` (README, "Delivery reports").
- A business's messages stop: its messaging credits or quota (README, "Messaging credits and quotas").

### A business's custom domain doesn't work

The business's domain page shows the step it's on. Check its DNS records (TXT, then the CNAME Vercel asks for), and that `DOMAINS_VERCEL_*` are set. The `domains/check` job re-checks working domains every 6 hours. README, "Custom domains".

### Payments

- A business paid but has no plan: the subscription lifecycle job's reconciliation applies missed payments within about a day; run it by hand to do it now. See [monitoring → A missed subscription payment](monitoring.md#a-missed-subscription-payment-missed-subscription-payment-applied).
- A refund: from Razorpay's dashboard. Plan-change refunds are made by the app (`subscription_refunds`).
- A booking deposit question: the business's own Razorpay account has the payment. MakerZone doesn't hold that money.

## Support tasks

| Request                                                            | What to do                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can't sign in                                                      | Password reset from the sign-in page. Five failed tries pause sign-in for 15 minutes (the Security page shows it). Check `audit.auth_events` for the email.                                                                                                                                                    |
| A business member lost their authenticator                         | No self-service recovery yet. Confirm who they are through their business's owner (a ticket from the owner's account), then remove their factor: Supabase dashboard → Authentication → the user, or the Auth admin API (`mfa.deleteFactor`). They set up a new one at the next sign-in. Note it in the ticket. |
| A platform admin lost their authenticator                          | Another Super Admin: **Super Admin → Platform users → Reset MFA**, with a reason (audited).                                                                                                                                                                                                                    |
| An owner left, or the owner's account is lost                      | Ownership changes need the business's say-so. Ask for proof (the legal entity, GSTIN), then follow the lawyer's advice. There's no admin tool for it on purpose.                                                                                                                                               |
| A business wants its data                                          | **Settings → Your data → Export** (owners). Support can't export for them.                                                                                                                                                                                                                                     |
| A business wants to leave                                          | **Settings → Your data → Delete this business** (owners): 30 days to change their mind, then erased. Invoices and payments are kept 8 years for tax.                                                                                                                                                           |
| A business deleted something by mistake                            | Soft-deleted records can come back with a fix in the database. After the 30-day erasure, only a backup has them ([backup and restore → Recover rows from a copy](backup-restore.md#recover-rows-from-a-copy)), with the owner's request in writing.                                                            |
| A customer asks a business's question (their bookings, their data) | Refer them to the business: it controls its customers' data.                                                                                                                                                                                                                                                   |
| Someone asks for data as an authority                              | To the owner and the lawyer. Nothing is shared without them.                                                                                                                                                                                                                                                   |
| Suspend a business (unpaid, abuse, a legal order)                  | **Super Admin → Businesses → Suspend**, with a reason. The owner is emailed.                                                                                                                                                                                                                                   |

## Changes

- Every change goes through a PR with green CI, then the Release workflow. Nothing changes in production by hand, except in the incident steps above, and those are written down in the incident log.
- Migrations reach production only through Release. Never `db push` to production from a laptop.
- Settings, plans, flags and templates change in the admin portal, with a reason. They're audited.

## Launch week

- **Day 1:** watch for two hours after opening sign-ups (launch checklist, section 7). Then morning and evening: Sentry, System health, tickets.
- **Days 2–7:** daily: the routine daily checks, the first businesses' setup (do they finish the setup wizard?), the first payments applied, and the first reminders sent. Note what support was asked; the answers become help articles.
- **End of week:** a short review of what came up, as for an incident.
