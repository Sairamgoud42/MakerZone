# Security checklist

This checklist goes through the controls in requirements §26.1 one by one. For each, it says what is in place, where the evidence is, and what is still open. Review it before every production release, and update it whenever a control changes.

**Status key**

- **Done:** in code and covered by a test or a CI check.
- **Partial:** the MVP part is done, and the rest is listed.
- **Action:** has to be set in a dashboard (Supabase, Vercel, GitHub). These are listed under [Before production](#before-production).
- **Later:** planned for a later phase (CR/ENT), as §26.1 says.

## Controls

| Control                                                 | Status     | Summary                                                                                                                                                                                                                       |
| ------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Secure sessions](#secure-sessions)                     | Partial    | SSR cookies (SameSite=Lax, Secure on Vercel), refreshed in the proxy, sign out everywhere. Not HttpOnly (by design). Session list is CR.                                                                                      |
| [MFA](#mfa)                                             | Done       | TOTP, enforced (aal2) for platform admins; optional for business members and then enforced by the database. Requiring it per business is ENT.                                                                                 |
| [Password policy and reset](#password-policy-and-reset) | Partial    | Min 10, letters and digits locally; cloud settings and leaked-password check are actions.                                                                                                                                     |
| [Login attempt monitoring](#login-attempt-monitoring)   | Done (CR)  | Events in `audit.auth_events`, a 15-minute lockout after repeated failures, and each user's own activity. Alerts are ENT.                                                                                                     |
| [Rate limiting](#rate-limiting)                         | Partial    | Supabase Auth limits; Vercel WAF rules are an action; API-key limits are ADV.                                                                                                                                                 |
| [Input validation](#input-validation)                   | Done       | Zod at every boundary, database constraints behind it.                                                                                                                                                                        |
| [CSRF](#csrf)                                           | Done       | SameSite cookies, Origin/Fetch-Metadata check in `route()`, strict JSON, Server Actions.                                                                                                                                      |
| [XSS](#xss)                                             | Done       | React escaping, CSP on every page, no tenant HTML or CSS.                                                                                                                                                                     |
| [Secure file uploads](#secure-file-uploads)             | Partial    | Sniffing, size limits, private buckets, 5-minute signed URLs, tenant paths. No image re-encoding yet.                                                                                                                         |
| [Secrets](#secrets)                                     | Partial    | Env schema keeps secrets out of `NEXT_PUBLIC_`; rotation runbook written; secret scanning and a tested rotation are open.                                                                                                     |
| [Service-role key](#service-role-key)                   | Done       | `server-only` module, lint rule against importing it in pages, routes and components.                                                                                                                                         |
| [Encryption](#encryption)                               | Done (MVP) | TLS and Supabase at-rest encryption, HSTS. Field-level encryption is ENT.                                                                                                                                                     |
| [Least privilege](#least-privilege)                     | Done       | RLS everywhere, no anon grants, checked by pgTAP.                                                                                                                                                                             |
| [Custom domains](#custom-domains)                       | Done       | TXT proof, first business to verify wins, re-checked every 6 hours; only working domains are served; the hosting token stays server-side.                                                                                     |
| [White label](#white-label)                             | Done       | Branding only for a business's own team in auth emails; signed Send Email Hook; images served without paths; no tenant HTML.                                                                                                  |
| [Data export](#data-export)                             | Done       | Owners only, past MFA; every table decided on (pgTAP); secrets left out; private bucket, 5-minute links; audited; deleted after 7 days.                                                                                       |
| [Account deletion](#account-deletion)                   | Done       | Owners only, past MFA, typed confirmation, 30 days to cancel; children-first erase of every table; finance kept 8 years without customers; append-only deletion audit.                                                        |
| [Privacy and consent](#privacy-and-consent)             | Done       | Terms and Privacy Policy accepted and versioned; append-only consent record; hashed, expiring unsubscribe links on the business's own host; one-click unsubscribe; withdrawal cancels queued marketing. Legal review: Action. |
| [Webhook security](#webhook-security)                   | Partial    | Razorpay: HMAC on the raw body, stored once per event, replays limited. Messaging webhooks come with SMS/WhatsApp.                                                                                                            |
| [Dependency security](#dependency-security)             | Done       | Dependabot, `pnpm audit` in CI, an override for one advisory.                                                                                                                                                                 |
| [Security testing](#security-testing)                   | Partial    | Isolation and authorization tests in CI, security E2E, and a weekly ZAP baseline scan. The pentest is open.                                                                                                                   |

## Secure sessions

- **Cookies.** Sessions use the `@supabase/ssr` cookies, which are SameSite=Lax.
  - **Secure:** `@supabase/ssr` doesn't set it by default. We add it on Vercel (Production and Preview, which are HTTPS only) through `sessionCookieOptions` (`src/lib/supabase/cookies.ts`). The browser client, the server client and the proxy all use it. Locally the app runs on plain http, so the flag is off there.
  - **Not HttpOnly:** by design in `@supabase/ssr`, because the browser client reads the session. This differs from §26.1, which asks for HttpOnly. The CSP covers the risk (see [XSS](#xss)), and no tenant-supplied script can run.
- **Our own cookies are HttpOnly.** The active workspace and branch cookies are httpOnly, SameSite=Lax, and Secure in production (`src/modules/tenants/services/workspaces.ts`).
- **Refresh.** `src/proxy.ts` refreshes the session on each request.
- **Sign out everywhere.** `signOut` with scope `"global"` ends every device's session and records `logout_all` (`src/modules/auth/services/auth-service.ts`, tested).
- **Later (CR):** a session list where users can see and end single sessions.

## MFA

- **Platform admins** must pass TOTP before the portal or `/api/v1/admin/*` works.
  - The app checks `aal2` (`getAdminContext`, which returns `403 MFA_REQUIRED`).
  - The database checks it again in `app_private.is_platform_admin()`.
- **Business members** (Task 11.9) can turn on an authenticator app at `/settings/security`. They then enter a code after the password (`/login/mfa`).
  - The database enforces it: a restrictive `mfa_verified` policy on every table authenticated users can reach, plus `storage.objects`, and `MZ030` from `user_permission_keys`. A password-only (`aal1`) session reaches nothing, through the API or PostgREST.
  - pgTAP `000_rls_everywhere` fails for a new table without the policy.
  - Turning it off needs `aal2`.
- **Evidence:** `tests/integration/admin-mfa.test.ts`, `tests/integration/tenant-mfa.test.ts`, pgTAP `091_tenant_mfa`, `src/modules/saas/services/admin-context.test.ts`, `src/modules/auth/services/mfa.test.ts`.
- **Later (ENT):** a business setting that requires it for every member.

## Password policy and reset

- **Local and CI** (`supabase/config.jsonc`):
  - `minimum_password_length: 10`
  - `password_requirements: "letters_digits"`
  - email confirmation is on
- **Reset** works through the forgot-password and reset-password pages.
- **Action:** set the same policy in each cloud project (Authentication → Policies). Also:
  - Turn on **leaked-password protection**. It needs the Supabase Pro plan.
  - Turn on **secure password change** (requires a recent sign-in). It is off locally so tests can change passwords.
  - Use the branded email templates and custom SMTP (Resend). Without custom SMTP, Supabase sends only a few emails per hour.

## Login attempt monitoring

- **Done:** sign-ins, failures, sign-outs, MFA verified/failed and other auth events are recorded in `audit.auth_events` (pgTAP `012_auth_events`).
- **Lockout** (Task 11.9): 5 failed sign-ins for an email, or 20 from one IP, within 15 minutes pause signing in for 15 minutes (`src/modules/auth/services/sign-in-guard.ts`). Refusals are recorded as `login_locked`. If the check fails, sign-in goes on rather than locking everyone out.
- **Activity:** each user sees their own sign-ins, failures and lockouts from the last 30 days at `/settings/security`.
- **Later (ENT):** alerts on bursts of failures, and CAPTCHA (Supabase supports Turnstile and hCaptcha).

## Rate limiting

- **Done:** Supabase Auth's own limits apply to sign-in, sign-up, token refresh, OTP checks and email.
  - The local values are in `supabase/config.jsonc` (`auth.rate_limit`), for example 30 sign-ins or sign-ups per 5 minutes per IP.
  - When Supabase refuses, the API answers `429 RATE_LIMITED` (`src/modules/auth/services/auth-service.ts`).
  - Re-sending an invitation within a minute is refused the same way.
- **Done:** the public booking portal (`/api/public/booking*`, task 7.11) counts requests in the database (`public.take_rate_limits`, fixed windows, keys stored as SHA-256), so every server instance shares the counts:
  - reading the offer and free times: 300 per IP per 10 minutes;
  - booking: 10 per IP per hour, 5 per phone number per day, 60 per business per hour.
  - Over a limit: `429 RATE_LIMITED` with `Retry-After`. Booking also needs a Cloudflare Turnstile CAPTCHA when `TURNSTILE_SECRET_KEY` is set (the release workflow requires it and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` in production). The CSP allows `https://challenges.cloudflare.com` (`script-src`, `frame-src`) only when the site key is set. Its database functions are executable by the service role only, so neither check can be skipped through the Data API.
- **Action:** in Vercel Firewall, add rate-limit rules for:
  - the auth pages
  - `/api/v1/auth/*`
  - `/api/public/*` (a first line in front of the limits above)
- **Later (ADV):** per-user and per-API-key limits.

## Input validation

- **API routes:** every route parses its body and query with Zod through `parseJson` and `parseQuery` (`src/lib/http/parse.ts`). Bad input returns `422 VALIDATION_FAILED` with field errors.
- **Server Actions** parse their input with the same module schemas, inside the `action()` wrapper (`src/lib/http/action.ts`). Forms validate with them in the browser too, but only for quicker feedback: the server checks again.
- **Environment:** the env schema validates variables at startup (`src/lib/env/schema.ts`).
- **Database:** check constraints, foreign keys, exclusion constraints (double bookings) and RLS still apply if a check in the app is missed. pgTAP `009_schema_review` checks that new tables follow the rules.

## CSRF

Three layers protect against CSRF:

1. **Cookies.** Session cookies are SameSite=Lax, so other _sites_ don't send them on POSTs.
2. **Origin check.** `route()` refuses unsafe methods (POST, PUT, PATCH, DELETE) from another origin, with `403 FORBIDDEN`, before the handler runs (`src/lib/http/cross-site.ts`).
   - SameSite alone isn't enough here: tenant subdomains (`<slug>.<platform domain>`) are the _same site_ as each other, so a page on one could post to another.
   - The check uses `Sec-Fetch-Site`, then falls back to comparing `Origin` with `Host` / `X-Forwarded-Host`.
   - Requests with neither header pass. These are non-browser clients, which authenticate with a Bearer token rather than cookies.
3. **Strict JSON.** `parseJson` accepts only `Content-Type: application/json`. A plain HTML form can't send that type, and a cross-site `fetch` with it needs a CORS preflight, which we never grant.

Server Actions have Next.js's built-in Origin check.

**Evidence:**

- `src/lib/http/cross-site.test.ts`, `src/lib/http/route.test.ts`, `src/lib/http/parse.test.ts`
- E2E: `tests/e2e/security.spec.ts` ("a state-changing API request from another site is refused")

## XSS

- **React escaping.** React escapes everything rendered. The code has no `dangerouslySetInnerHTML`.
- **No tenant HTML or CSS.** Tenants set only colours, a logo and text (branding), and these are validated values, not markup.
- **Content-Security-Policy** on every page (`src/lib/http/security-headers.ts`, set in `next.config.ts`):
  - `default-src 'self'`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`; `frame-ancestors 'none'`
  - images only from the site, `data:`, `blob:` and the Supabase project
  - connections only to the site, Supabase (https and wss) and Sentry
  - `upgrade-insecure-requests` on Vercel
  - **Razorpay Checkout, only when `RAZORPAY_KEY_ID` is set** (task 9.2):
    - `script-src` adds `https://checkout.razorpay.com`.
    - `frame-src` adds `https://api.razorpay.com` and `https://checkout.razorpay.com`.
    - `connect-src` adds `https://api.razorpay.com` and `https://lumberjack.razorpay.com`.
    - Razorpay publishes no CSP list, so these are the origins Checkout uses. Check them with a test-mode payment and the browser console open.
    - The allowance is app-wide, not only on the subscription page, because a document keeps the headers it was loaded with through client-side navigation.
- **Trade-off: `script-src 'self' 'unsafe-inline'` (no nonces).**
  - Next.js needs inline scripts. A nonce-based CSP makes every page render dynamically, which turns off Partial Prerendering and the `cacheComponents` caching this app uses (see the Next.js CSP guide).
  - So scripts are limited to our own origin plus inline. `'unsafe-eval'` is **not** allowed in production.
  - Zod's JIT would probe for eval, so it is turned off in the browser (`src/lib/zod-jitless.ts`).
  - Revisit nonces or hashes if Next.js supports them without dynamic rendering.
- **Other headers.**
  - Pages: `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`. With Razorpay configured, `same-origin-allow-popups` instead: some payment methods (netbanking, card checks) continue in a popup that reports back to Checkout. Pages still can't be opened and controlled by another site.
  - Every response, `/api` included: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a `Permissions-Policy` that turns off camera, microphone, geolocation and topics, and HSTS on Vercel. No `X-Powered-By` (`poweredByHeader: false`).
  - `/api/*` gets no CSP, so the browser's own PDF viewer still opens invoice PDFs.
- **Evidence:** `src/lib/http/security-headers.test.ts`. E2E: `tests/e2e/security.spec.ts` checks the headers, and checks that the login page runs with **no CSP violations**.
- **Help centre Markdown** (Task 12.3) is the only formatted text. `src/lib/markdown.ts` parses a small subset into a tree and `src/components/shared/markdown.tsx` renders it as React elements, so HTML in an article shows as text. Links keep only `http(s):`, `mailto:`, `/path` and `#anchor`; any other link (`javascript:`, `data:`, `//host`) stays plain text. Links to other sites open in a new tab with `rel="noopener noreferrer"`. Only platform admins with MFA write it (`src/lib/markdown.test.ts`, `src/components/shared/markdown.test.tsx`).
- **Later:** other rich text (e.g. notes with formatting) would need the same: parse it, never render it as HTML.

## Secure file uploads

- **Real type from the content.** The file's first bytes decide its type (`sniffFileType` in `src/modules/core/files.ts`). The file name and the browser-reported type are not trusted.
- **Size limits.** Each upload kind has a maximum size in the app. The buckets also enforce limits: `tenant-files` 50 MB, `user-files` 5 MB and images only.
- **Private buckets.** Both buckets are private (pgTAP `000_rls_everywhere`). Objects live under `{tenant_id}/…`, and storage policies allow only the caller's tenants.
- **Short-lived URLs.**
  - Downloads use signed URLs that live 5 minutes (`DOWNLOAD_URL_SECONDS`).
  - The branding logo and favicon use 1 hour, so pages can cache them.
  - Signed upload URLs are made by the server after the checks.
- **Evidence:** `tests/integration/files.test.ts`, `src/modules/core/files.test.ts`.
- **Open:** images (logos, avatars) are not re-encoded. A re-encode step (e.g. with `sharp`) would strip metadata and anything hidden in the file. Until then, images are served only from private buckets with `nosniff`.

## Secrets

- **Env schema.** `src/lib/env/schema.ts` separates browser variables (`NEXT_PUBLIC_*`) from server-only secrets.
  - Secret keys must look like secret keys (`SUPABASE_SECRET_KEY` must start with `sb_secret_`).
  - The publishable key must start with `sb_publishable_`, so a secret can't be pasted into a public variable by mistake.
- **Server-only access.** Server values are read only through `@/lib/env/server`, which imports `server-only`.
- **Vercel.** Variables are set per environment (Production and Preview), see the README.
- **Not needed yet:** tenant secrets (payment or messaging credentials per tenant). When they arrive, keep them in **Supabase Vault**, not in tables.
- **Action:** turn on GitHub **secret scanning** and **push protection** (Settings → Code security).
- **Rotation:** [docs/runbooks/key-rotation.md](runbooks/key-rotation.md) covers every secret: where it lives, how to replace it without downtime, how to check. **Open:** test one rotation before go-live, and log it there.

## Service-role key

- **Server-only client.** The only client with the secret key is `src/lib/supabase/admin.ts`. It imports `server-only`, so importing it from client code fails the build.
- **Lint rule.** `no-restricted-imports` in `eslint.config.mjs` forbids importing it anywhere in `src/app`, `src/components` or `src/hooks`, server code included. Only modules and services use it.
- **Narrow use.** It is used only for what a user's client can't do (auth admin calls, auth events, notifications, platform users, storage URLs). Every query filters by `tenant_id` explicitly.

## Encryption

- **In transit.** TLS on Vercel and Supabase. HSTS (`max-age` two years, `includeSubDomains`) is sent on Vercel, and `upgrade-insecure-requests` is in the CSP.
- **At rest.** Supabase encrypts the database and storage at rest.
- **Later (ENT):** field-level encryption, together with clinical data and tenant secrets.

## Least privilege

pgTAP checks this on every PR:

- **`000_rls_everywhere`:**
  - RLS is on for every table in `public`, `platform` and `audit`.
  - Every table has a policy, except the service-only tables.
  - No table is granted to `anon`.
  - Service-only tables aren't granted to `authenticated`.
  - Policies use `(select auth.uid())`.
  - The buckets are private.
- **`009_schema_review`:** tenant-leading indexes, FK indexes, and the `(tenant_id, id)` keys for composite FKs.
- **`010_tenant_isolation`:** one tenant can't read another's rows.

Roles are permission-based (`004_rbac`), and a new member gets only what their role grants. Functions use `security definer` only where they must, with an empty `search_path`.

**Support tickets** (Task 12.1) are service-only tables, reached through functions. A business sees its own tickets, never support's internal notes or who a ticket is assigned to. Platform support sees every ticket only with MFA (aal2), and its replies, notes and changes are audited (pgTAP `093_support_tickets`, `tests/integration/support-tickets.test.ts`). The new-ticket form asks people not to send passwords or card numbers. **Ticket attachments** (Task 12.2) live in the private bucket under `{tenant}/support/{ticket}/`, which members can't reach with their own session. Uploads go to a signed URL for one path the database picked. Before a file is recorded the server checks the path and its first bytes and deletes anything that isn't a PDF or an allowed image; the type and size come from Storage. Downloads are 5-minute signed URLs made after the database said who may see the file, and support's internal files never reach the business (pgTAP `094_support_attachments`, `tests/integration/support-attachments.test.ts`).

**The help centre** (Task 12.3) is public on purpose, so it holds no business data. Its tables are service-only. Signed-out visitors read through security-definer functions that return only published content; a draft is a 404. Searches are bounded (2–100 characters, at most 100 results) and `LIKE` wildcards are escaped. Writing needs a platform admin with MFA (aal2), and every change is audited (pgTAP `095_help_centre`, `tests/integration/help-centre.test.ts`).

## Custom domains

Task 12.4 lets a business serve its site on its own domain. What keeps that safe:

- **Proof of control:** a business proves a domain with a TXT record `_makerzone-verify.<domain>` holding a random 128-bit token the database made. Until then the domain serves nothing and holds nothing: another business may add the same name, and whichever verifies first gets it (the unique index covers verified domains only). A verified domain can't be added by anyone else. Someone who owns a domain another business still has asks support, who remove it with a reason (audited; the business is told).
- **Takeover:** working domains are re-checked every 6 hours: the TXT record must still be there, the hosting provider must still have the domain, its DNS must point here, and HTTPS must work. After 4 failed checks in a row the domain stops serving and stops being the main address. Removed domains are taken off the hosting provider at once (the job retries), so a domain nobody uses any more doesn't stay attached to the project.
- **Host header:** the proxy maps a Host header to a business only through `public_site_by_hostname`, which returns working (`active`, verified) domains of active businesses. Anything else is 404, and the context headers clients send are dropped. The redirect to a business's main address goes to the hostname the database has for that business, never one from the request, so it can't be used as an open redirect.
- **Names refused:** MakerZone's own addresses (`<platform>` and its subdomains), the hosting provider's (`*.vercel.app`, `*.vercel-dns.com`) and names that aren't public (`.localhost`, `.local`, `.internal`, `.invalid`, `.example`, `.test`, `.onion`). The database checks the name's form again.
- **HTTPS probe:** a plain `GET https://<domain>/api/health`, without credentials, redirects not followed, 8-second timeout, reduced to yes or no. With Vercel it only runs after Vercel reports the domain's DNS points at it, so a business can't aim it at another address.
- **Hosting token:** `DOMAINS_VERCEL_TOKEN` is server-only (env schema) and only sent to `api.vercel.com`. Vercel's error text is logged, not shown to businesses.
- **Who:** only `business_admin.settings.manage` (owners and admins) changes a business's domains, checked by the guard and again in the database; the job's functions (`claim_domain_checks`, `record_domain_check`) are service-role only, and `/api/internal/domains/check` needs `CRON_SECRET`. Every change is audited.
- **CAPTCHA:** the booking portal's Turnstile widget only works on the hostnames added to it, so each business's domain must be added there too (see the [deploy runbook](runbooks/deploy.md)).

## White label

Task 12.5 shows a business's branding on its site, its team sign-in page, its invitations and its auth emails. What keeps that safe:

- **Auth emails go out signed in:** Supabase calls `POST /api/hooks/auth/send-email` with a Standard Webhooks signature (HMAC-SHA256 of `<id>.<timestamp>.<raw body>` with `SUPABASE_AUTH_EMAIL_HOOK_SECRET`), checked in constant time on the raw body before it is parsed; more than 5 minutes off is refused (a replay). A bad signature gets 401 and nothing is sent. Bodies over 64 KB are refused unread. Without the secret the route answers 404. The same verifier checks Resend's (Svix) delivery reports.
- **No branded phishing:** anyone can ask for a password reset naming any business (`?business=` rides in the link). The hook brands the email only when the person it goes to is an active or invited member of that active business (`auth_email_branding`, service role only); everyone else gets MakerZone's. The business never chooses the text, the link or the recipient: Supabase does.
- **Links unchanged:** the email's link is Supabase's own verify link with Supabase's `redirect_to` (already on its allow-list), so the hook can't send anyone elsewhere; the sign-in after a click is the same as before. Tokens and addresses are not logged.
- **Images:** `GET /api/branding/{slug}/{kind}` serves only an active business's current logo or favicon (PNG, JPEG, WebP or ICO, checked at upload; never SVG), with its stored type and `nosniff`. The address names a version (an md5 prefix of the file's id), never a storage path; the bucket stays private and `branding_image` is service-role only.
- **No tenant markup:** names, colours and logo URLs go into emails escaped (`src/services/email/html.ts`); a colour that isn't `#rrggbb` falls back to the default and a logo URL must be http(s). Pages show the logo as an `<img>` from our own host (CSP `img-src 'self'`).
- **Team sign-in:** `?business=` only changes the page's look after the slug is checked (`slugSchema`) and found. After signing in, the business opens only if the person is a member of it (the usual workspace list); the session stays on the app host.

## Data export

Task 12.6 lets a business's owner download everything the business keeps here. An export is the business's whole customer list in one file, so:

- **Owners only:** `request_data_export`, `list_data_exports` and `data_export_download` call `app_private.require_owner`: an active owner of an active business, past their authenticator (MZ030 otherwise). Admins and staff can't, whatever their role allows. The routes run the guard first, then the database checks again. The job's functions (`claim_data_export`, `data_export_plan`, `data_export_rows`, `data_export_files`, `save_data_export_progress`, `complete_data_export`, `fail_data_export`, `expire_data_exports`) are service-role only, and `/api/internal/data-exports/run` needs `CRON_SECRET`.
- **One business's rows:** every read filters by the export's own `tenant_id`; the table names come from `app_private.data_export_tables` (written by migrations only), quoted with `%I`, never from a request. Rows are read in primary key order, by key, so nothing is skipped while the business keeps working.
- **No secrets in it:** one-time codes and tokens (`token_hash`, `code_hash`, `verification_token`), sign-in sessions, idempotency keys, the message queue (its links sign people in) and the online payment keys are left out. pgTAP 098 fails when a table with a `tenant_id` isn't listed, so a new table is decided on, not exported by default. Support's internal notes and attachments stay out, as the business never sees them.
- **Where it is kept:** the private `data-exports` bucket, without policies (only the service role), under `<tenant>/<request>/part-n.zip`. A download is a 302 to a 5-minute signed link, made on each click after the owner check, with `no-store` and no referrer. Parts are deleted 7 days after the export is ready, and those of failed exports straight away.
- **Limits and trail:** one export at a time and 3 a day per business. Asking, each download, finishing and failing are audited. Failures show the owner a fixed message; details go to the logs.
- **In the files:** CSV cells that start with `=`, `+`, `-` or `@` get a leading `'` (CSV injection); uploaded files keep their bytes, under a name that can't leave its folder.

## Account deletion

Task 12.7 lets a business's owner delete the business and its data. It can't be undone, so:

- **Owners only, on purpose:** `request_account_deletion` and `cancel_account_deletion` call `app_private.require_owner` (an active owner, past their authenticator). The owner types the business's web address name; the deletion waits 30 days, and every owner is told at once, 3 days before, and when it is cancelled. Super Admins (with MFA) can cancel it with a reason. Once it has started, it can't be stopped.
- **The job only:** the job's functions (`claim_account_deletion`, `begin_account_deletion`, `account_deletion_objects`, `account_deletion_files_removed`, `erase_account_data`, `finish_account_deletion`, `fail_account_deletion`, `release_account_deletion`, `account_deletion_reminders`, `purge_account_deletions`) are service-role only, and `/api/internal/account-deletions/run` needs `CRON_SECRET`.
- **The audit bypass:** `audit.logs`, `audit.auth_events`, the subscription events and system roles refuse deletes. They allow one only while the transaction's `app.erasing_tenant` setting names the row's business **and** the database user isn't `anon` or `authenticated`. Anyone can set a custom setting, so the role check is what keeps it to the job. An unset setting is read as "no" (`coalesce(..., false)`); pgTAP 004 and 099 check that system roles and audit rows still can't be deleted.
- **One business's rows:** every delete filters by the deletion's own `tenant_id`; table names come from the catalogue (`pg_constraint`) and `app_private.data_export_tables`, quoted with `%I`, never from a request. pgTAP 099 checks that another business's rows are untouched.
- **What is kept, and why:** invoices, payments and subscription records stay 8 years for tax law, without the customer: the link, notes, phone and email are removed, and the name and address stay only where GST needs them (B2B, or ₹50,000 and over). Then they are purged.
- **The trail:** `audit.deletion_audit` is append-only (no update, delete or truncate, even for the job), outside the business's own data, and records who asked and cancelled, each step and the rows of each table deleted and kept.
- **Files:** the business's objects in `tenant-files` and `data-exports` are removed before its rows; the job refuses to finish while any remain.

## Privacy and consent

Task 12.8 (§26.2, DPDP Act 2023):

- **Notice and acceptance:** `/legal/terms` and `/legal/privacy` are versioned (`platform.legal_documents`); `legal_acceptances` records who accepted which version, when and how (sign-up or the workspace prompt). It is service-only and can't be updated: `legal_status()` and `accept_legal_documents()` read and write the caller's own rows, and accept only the current versions (`MZ042` otherwise). Versions sent at sign-up that don't exist are ignored.
- **Consent record:** `customer_consent_events` is append-only (no update, delete or truncate) and written only by triggers on `customers.marketing_consent` and customers' `notification_preferences`, so every change is recorded whichever path made it. The source comes from a transaction setting (`app.consent_source`) set only inside the functions for the link and the booking; anything else is recorded as the team (`staff`, with `auth.uid()`) or the import. A user can set that setting too, but only to label a change they are allowed to make anyway.
- **Unsubscribe links:** a random 24-byte token per marketing message; only its hash is stored (`customer_consent_links`, service-only), it expires after 400 days, and expired ones are purged as new ones are made. The functions that read it (`consent_preferences`, `set_consent_preferences`) are service-role only, take the business from the host (`x-mz-site-tenant-id`, set by the proxy), and answer "not found" for another business's link, an expired one or a deleted customer. Opening the page changes nothing (link scanners); the one-click `POST` (RFC 8058) withdraws marketing only. Both are rate-limited per address (`consent.open.ip` 120 and `consent.change.ip` 30 per 10 minutes).
- **Withdrawal works at once:** marketing consent going from yes to no cancels the customer's queued birthday, anniversary and re-visit messages, logged in `notification_logs`; a channel turned off is honoured by `queue_customer_message` as before.
- **Booking consent:** `record_booking_marketing_consent()` (service-role) only marks consent for an online booking made in the last 10 minutes, and only when the box was ticked; it is never assumed.
- **What a customer's link shows:** the business's name, the customer's first name and their choices, never their contact details.

## Webhook security

- **Razorpay** (`POST /api/webhooks/razorpay`, task 9.1):
  - The `X-Razorpay-Signature` HMAC-SHA256 is checked on the raw body, in constant time, before the body is parsed. A bad signature is refused (401) and nothing is stored.
  - Each event is stored once (`webhook_events`, unique per provider and event id) and handled once; a repeat delivery only gets its 200 again.
  - Only the body is signed, not the event id header. So events whose signed `created_at` is more than 72 hours old are refused (Razorpay retries for 24), and handlers key their work on Razorpay's own ids (a payment is applied once).
  - Bodies over 256 KB are refused before they are read. Without `RAZORPAY_WEBHOOK_SECRET` the endpoint answers 404.
  - Only the verified webhook (`subscription.charged`, task 9.2) activates or renews a subscription, or the reconciliation (task 9.6) when that webhook was missed. The reconciliation reads the payment from Razorpay's API with the key pair, server to server, and applies it only if Razorpay says it was captured. `subscription.pending`, `halted`, `cancelled` and `completed` (task 9.3) only move it toward ending, and one older than the last payment changes nothing. The checkout's success response in the browser is checked (`verifyCheckout`, HMAC with the key secret) only to update the page. The amount charged is priced in the database (`start_subscription_checkout`), never taken from the browser.
  - Refunds (upgrade credits, task 9.4) are computed in the database from the recorded payment, its period and `billing.upgrade_credit_percent`, never from the request. Only the server sends them (`claim_subscription_refunds` and `finish_subscription_refund` are service-role only), at most once per upgrade (unique per change), and never more than the payment's unused share less what was already refunded from it. Each one carries our id in Razorpay's notes and is looked up before it is sent, so a retry can't refund twice.
  - GST invoices and credit notes (task 9.5) are issued only by the server (`issue_subscription_invoices` is service-role only), from the recorded payments and refunds, never from a request. Signed-in users can only read them (`subscription_invoices`: SELECT, RLS on `business_admin.subscription.view`), and the PDF route reads through RLS and the business's id, so a business sees only its own. They are never updated or deleted; numbers are gap-free under a lock.
  - `subscription.authenticated` (task 9.4) only records the owner's authorisation of a scheduled change already made in the app. It charges nothing and changes no plan.
- **Messaging webhooks** (SMS, WhatsApp, delivery receipts) come with Phase 10, the same way.
- **The internal endpoints** `/api/internal/notifications/dispatch` and `/api/internal/subscriptions/lifecycle` (cron) check their shared secret with `timingSafeEqual` (`isCronRequest`, `src/lib/http/cron.ts`).

## Dependency security

- **Dependabot** (`.github/dependabot.yml`):
  - Weekly npm and GitHub Actions updates. Minor and patch updates are grouped into one PR.
  - Majors of the framework and of the libraries with known breaking changes are ignored, and upgraded by hand.
- **CI** runs `pnpm audit --prod --audit-level high`. A high or critical advisory in what ships fails the build.
- **Override** (`pnpm-workspace.yaml`): `exceljs` pins `unzipper@0.10`, which has a zip-slip advisory (GHSA-2756-j7rr-9464). The override moves it to `^0.12.4`.
- **`shadcn` is a dev dependency.** It is a CLI and was never needed at runtime.

**Known lower advisories (reviewed 2026-12-09, not reachable):**

| Advisory                       | Package (path)                                      | Why it does not affect us                                                                          |
| ------------------------------ | --------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| GHSA-w5hq-g745-h8pq (moderate) | `uuid@8` (`exceljs`)                                | The bug is in v3/v5/v6 with a caller-supplied buffer; `exceljs` uses v4 only.                      |
| GHSA-c6wh-w8c3-cv3g (moderate) | `glob@7` (`exceljs` → `archiver`)                   | Needs an absolute `ignore` pattern and braces in the root path; we only write workbooks to memory. |
| GHSA-3924-r96c-gp9w (low)      | `minimatch@11` (`@sentry/nextjs` → bundler plugins) | Build-time source-map upload only; no user input.                                                  |

Remove each entry when a fixed version lands (Dependabot will open the PR).

## Security testing

- **CI on every PR:**
  - **pgTAP:** RLS, grants, isolation, and the permission checks inside RPCs.
  - **API integration tests** against a local Supabase, two tenants each. Covered:
    - cross-tenant reads and writes
    - every API route, found from the files (`route-sweep.test.ts`): signed out, a forged token, another business's header and another business's record ids all get a refusal, never a 5xx or the records
    - role permissions
    - plan limits and module entitlements
    - admin MFA
  - **E2E** (`tests/e2e/security.spec.ts`):
    - security headers
    - CSP with no violations
    - cross-site POST refused
- **OWASP ZAP baseline** (`.github/workflows/zap.yml`, weekly, by hand, and on PRs that change the headers or the rules). It scans a production build on a local stack, signed out:
  - the platform (home, sign-in, sign-up, legal pages)
  - the help centre
  - the admin sign-in
  - a made-up business's own site and booking page

  It is a spider and a passive scan: no attacks, nothing leaves the runner. `.zap/rules.tsv` sorts the findings:
  - **FAIL** (the scan fails): what this checklist promises. Framing refused, `nosniff`, a CSP and a `Permissions-Policy` everywhere, no `X-Powered-By` or server version, no permissive CORS, no mixed content, no debug errors, no session ids in URLs.
  - **WARN** (in the report, for a person): the trade-offs above. These are `'unsafe-inline'` in the CSP; no `Cross-Origin-Embedder-Policy`, which would break Storage images and Razorpay's frames; and Turnstile's and Razorpay's scripts without SRI.
  - **IGNORE**: what doesn't apply over http on localhost (HSTS, Secure cookies), CSRF tokens (JSON APIs refused cross-site by origin instead), and informational rules.

  The reports are uploaded as `zap-reports`. Fixed so far:
  - `X-Powered-By: Next.js` (rule 10037), found while setting the scan up;
  - the first scan (rule 10024): public forms without a method were sent as GET if submitted before the page loaded, with the email and password in the URL. The sign-in, sign-up, password, MFA and business-site forms now say `method="post"`; `tests/unit/form-methods.test.ts` fails on a public form without one.

- **Open (CR):**
  - a ZAP scan of a Preview or staging deployment, signed in, by a person (it needs the deployment and a test account)
  - a third-party penetration test before commercial launch

## Before production

These need the project owner's accounts, so they are done in dashboards, not in code:

1. **Supabase (each cloud project):**
   - password policy: min 10, letters and digits
   - leaked-password protection (Pro)
   - secure password change
   - email confirmation on
   - custom SMTP and branded templates
   - TOTP MFA on
   - review the Auth rate limits
2. **Vercel Firewall:** rate-limit rules for auth pages and auth APIs (and the booking portal later). Turn on Attack Challenge Mode when under attack.
3. **GitHub:**
   - secret scanning and push protection
   - Dependabot alerts and security updates
   - branch protection requiring CI (needs Pro or a public repo)
4. **Domains:** HSTS includes subdomains, so every subdomain of the platform domain must serve HTTPS. Vercel does this for the domains it hosts.
5. **Custom domains:** set the Vercel domain variables, and add businesses' domains to the Turnstile widget ([deploy runbook](runbooks/deploy.md)).
6. **Test one key rotation** ([key rotation runbook](runbooks/key-rotation.md)) before go-live.
7. **Legal texts (Task 12.8):** have a lawyer review `/legal/terms`, `/legal/privacy` and the business privacy notice (`src/app/sites/[slug]/privacy`), then take the "working draft" note out and publish them as a new version. Set **Super Admin → Settings → Privacy Policy: grievance officer** and **grievance email**.
