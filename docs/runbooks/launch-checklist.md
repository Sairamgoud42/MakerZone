# Launch checklist

The go/no-go list for the commercial launch (requirements Phase 12B: test gap closure → load tests → RLS performance review → OWASP ZAP → external pentest → DPDP/legal + CA review → launch checklist → operational runbook → launch).

How to use it:

- Each section has an owner, and is signed off at the bottom with the date.
- Nothing launches with an open **blocker** (B). The other items (–) can follow in the first weeks, but each needs a date.
- The technical steps are in the [deploy runbook](deploy.md#first-release). This list says _whether_ they are done, not _how_.
- Legal points here are reminders of what to ask, not advice. The lawyer and the CA decide.

**Status (2026-12-31):** everything that can be built in the repo is done (section 1). Everything else needs the owner's accounts, a lawyer, a CA or a pentester.

## 1. Built and tested (in the repo)

|     | Item                                                                                                                                                                                                          | Where                                            | Status |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------ |
| B   | CI green on `main`: lint, types, unit, pgTAP, API integration, E2E smoke, critical flows and the restore drill                                                                                                | `ci.yml`                                         | Done   |
| B   | Every API route refuses signed-out, forged-token and other-business callers, with no 5xx and no data shown                                                                                                    | `tests/integration/route-sweep.test.ts` (#142)   | Done   |
| B   | Load test within NFR-03: p95 for slot search 225 ms (target 500), portal free times 213 ms, calendar 54 ms, invoice 50 ms, payment 33 ms (target 400); 0% errors at about 22 requests a second on a CI runner | `tests/load/api.js`, workflow "Load test" (#143) | Done   |
| B   | RLS performance review: helpers once per statement, indexed policy columns, one permissive policy per command                                                                                                 | pgTAP `101_rls_performance` (#144)               | Done   |
| B   | OWASP ZAP baseline of the signed-out pages, weekly, with the guaranteed headers set to FAIL. Its findings are fixed: `X-Powered-By`, and forms sent as GET (password in the URL) before the page loaded       | workflow "Security scan (ZAP)" (#145)            | Done   |
| –   | Security E2E: headers, CSP without violations, cross-site POST refused                                                                                                                                        | `tests/e2e/security.spec.ts`                     | Done   |

## 2. Security (owner: you, with the pentester)

|     | Item                                                                                                                     | Notes                                                                                                                                                                                                                                                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B   | **External penetration test** on staging, with test accounts for two businesses, a platform Support Admin and a customer | Scope: the API and pages, tenant isolation (header, id and host tampering), business sites and custom domains, file uploads and downloads, the booking portal (CAPTCHA, limits), payments and webhooks, the admin portal and MFA, Supabase directly (PostgREST with a user's token, Storage). Fix every critical and high finding, then have them retested. |
| B   | Supabase settings on production ([security checklist → Before production](../security-checklist.md#before-production))   | password policy, leaked-password protection, email confirmation, custom SMTP, TOTP MFA, Auth rate limits                                                                                                                                                                                                                                                    |
| B   | Production secrets made for production, none copied from dev or staging                                                  | Each one in the [key rotation](key-rotation.md) table has its production value.                                                                                                                                                                                                                                                                             |
| B   | Every platform admin has MFA, and only the people who need it have access                                                | Super Admin → Platform users; GitHub, Vercel, Supabase, Razorpay, Resend, MSG91 and Meta members                                                                                                                                                                                                                                                            |
| –   | ZAP scan of staging **signed in** (a business owner, then a Support Admin)                                               | The weekly scan covers signed-out pages only. Use ZAP's authenticated scan, or Burp, as part of the pentest.                                                                                                                                                                                                                                                |
| –   | Vercel Firewall rate-limit rules for sign-in, sign-up, password reset and the booking portal                             | [Security checklist](../security-checklist.md#before-production) item 2                                                                                                                                                                                                                                                                                     |
| –   | GitHub secret scanning, push protection, Dependabot alerts, branch protection requiring CI                               | [Security checklist](../security-checklist.md#before-production) item 3                                                                                                                                                                                                                                                                                     |

## 3. Legal and compliance (owner: you, with a lawyer and a CA)

|     | Item                                                                                                                      | Notes                                                                                                                                                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B   | A lawyer reviews `/legal/terms`, `/legal/privacy` and the business privacy notice, then they're published as new versions | Plain-English drafts from Task 12.8. Everyone accepts the new version at their next visit.                                                                                                                                                                                                      |
| B   | **DPDP Act 2023 and the DPDP Rules:** confirm MakerZone's roles                                                           | It is the Data Fiduciary for its own users (owners and staff), and a processor for the businesses' customer data, which the businesses control. Ask whether a data processing agreement with businesses is needed (in the Terms or separate), and which Rules already apply on the launch date. |
| B   | Grievance officer and email set in **Super Admin → Settings**                                                             | They're shown in the Privacy Policy and the business notices. Someone must read that inbox.                                                                                                                                                                                                     |
| B   | Breach process agreed with the lawyer                                                                                     | Who tells the Data Protection Board, the affected people and the businesses, and how fast. The [operations runbook](operations.md#security-incident-or-personal-data-breach) has the steps and the deadlines to confirm.                                                                        |
| B   | **CERT-In directions (2022):** how to report a cyber incident within 6 hours, and keep logs for 180 days                  | Vercel keeps logs for days, not months. Decide on a log drain (Vercel → Log Drains) or another store, and ask the lawyer what has to be kept.                                                                                                                                                   |
| B   | **CA:** GST registration, the SAC code on platform invoices, and one test invoice and credit note checked                 | [Deploy runbook](deploy.md#first-release) step 3, "GST invoices". Platform details in **Super Admin → Settings**. Ask about e-invoicing: it isn't built, and it is required above a turnover threshold.                                                                                         |
| B   | Razorpay account activated for live payments (KYC)                                                                        | Razorpay checks the website for terms, privacy, a refund and cancellation policy, and contact details. Confirm with the lawyer that the Terms cover refunds and cancellations, or add a page.                                                                                                   |
| –   | SMS: the sender ID and the platform's templates registered on DLT (TRAI) and with MSG91                                   | Without them Indian SMS isn't delivered. Email works without it.                                                                                                                                                                                                                                |
| –   | WhatsApp: the Business account verified and the platform's templates approved by Meta                                     | Same: until then, WhatsApp messages aren't sent.                                                                                                                                                                                                                                                |
| –   | Open decisions from Task 12.8, decided or accepted                                                                        | The README's Privacy section lists them: the non-blocking banner, consent recorded before 12.8 without a source, SMS STOP, portal toggles, business policies, and the white-label notice naming MakerZone as processor.                                                                         |

## 4. Production set up (owner: you; [deploy runbook](deploy.md#first-release))

|     | Item                                                                                                                                                                                                                                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B   | Decisions in [Before the first release](deploy.md#before-the-first-release) made: Vercel Pro, Supabase Pro in Mumbai, PITR or not, staging, domain                                                                                                         |
| B   | Supabase production project and settings (deploy runbook steps 1–2), the Send Email Hook on, `SUPABASE_AUTH_EMAIL_HOOK_SECRET` set                                                                                                                         |
| B   | Vercel production variables and domains (step 3); the Release workflow's variable check passes                                                                                                                                                             |
| B   | Every schedule running with `CRON_SECRET` (step 4): notifications dispatch and booking deposits every 5 minutes, data exports every 5 minutes, account deletions hourly, domains every 10 minutes, CRM reminders hourly, the subscription lifecycle hourly |
| B   | GitHub `production` environment (step 5), the first Release (step 6), the first Super Admin (step 7), production deploys only through Release (step 8)                                                                                                     |
| B   | Monitoring set up and both alerts tested, with the [monitoring drill log](monitoring.md#setup) filled in                                                                                                                                                   |
| B   | Backups: [before claiming backups](backup-restore.md#before-claiming-backups) done, the first restore drill logged                                                                                                                                         |
| –   | One key rotation tested and logged ([key rotation](key-rotation.md#rotation-log))                                                                                                                                                                          |
| –   | The load test run against staging, with numbers compared to the CI run (README, "Load tests")                                                                                                                                                              |

## 5. Content and commercial set up (owner: you)

|     | Item                                                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------- |
| B   | Plans, prices (GST-exclusive), limits and add-ons final in **Super Admin → Plans**. Unused plans hidden.        |
| B   | Platform settings: email sender name, support email and phone, the GST rate on platform invoices                |
| B   | Razorpay live keys and the live webhook; one real payment of the smallest plan made and refunded                |
| –   | Help centre: articles for signing up, the setup wizard, booking, billing, the booking portal, and subscriptions |
| –   | Notification texts reviewed in **Super Admin → Templates**                                                      |

## 6. People and operations (owner: you)

|     | Item                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------- |
| B   | The [operations runbook](operations.md) read by whoever is on call, with its contact list filled in     |
| B   | Someone answers support tickets (admin portal → Support) and the support email, on stated hours         |
| B   | The on-call person can open Vercel, Supabase, Sentry and the admin portal (MFA) from their phone        |
| –   | A first-week plan: who looks at what, daily (see [operations → Launch week](operations.md#launch-week)) |

## 7. Launch day

1. Run the **Release** workflow (deploy runbook, "Releasing"). Its smoke test passes.
2. Do the end-to-end check by hand (deploy runbook step 10): sign up a test business, book, bill, check the emails, close the test business.
3. Book on a business site from a phone, signed out, with the CAPTCHA.
4. `/api/health/ready` is OK. The uptime and cron monitors are green.
5. Open sign-ups. Announce.
6. Watch for the first two hours: Sentry, the Super Admin dashboard (System health), Vercel and Supabase usage.

## Sign-off

| Section                   | Owner | Date | Notes |
| ------------------------- | ----- | ---- | ----- |
| 1. Built and tested       |       |      |       |
| 2. Security               |       |      |       |
| 3. Legal and compliance   |       |      |       |
| 4. Production set up      |       |      |       |
| 5. Content and commercial |       |      |       |
| 6. People and operations  |       |      |       |
| **Go / no-go**            |       |      |       |
