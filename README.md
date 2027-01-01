# MakerZone

Multi-tenant business management SaaS (appointments, CRM, billing, reports; inventory and e-commerce later).
Modular monolith: Next.js (App Router, TypeScript) + Supabase (Postgres + RLS, Auth, Storage).

Full requirements and architecture: [docs/requirements/SaaS_Requirements_and_Implementation_Plan.md](docs/requirements/SaaS_Requirements_and_Implementation_Plan.md)

## Prerequisites

| Tool             | Version                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| Node.js          | 24 (see `.nvmrc`)                                                                                       |
| pnpm             | 10                                                                                                      |
| Supabase account | a cloud **dev** project for local development (from Task 1.4). Docker is **not** needed on your machine |

## Getting started

```bash
pnpm install
pnpm dev          # http://localhost:3000
```

## Scripts

| Command                    | Purpose                                     |
| -------------------------- | ------------------------------------------- |
| `pnpm dev`                 | Start the dev server                        |
| `pnpm build`               | Production build                            |
| `pnpm start`               | Run the production build                    |
| `pnpm lint`                | ESLint (incl. architecture boundaries)      |
| `pnpm typecheck`           | TypeScript check (no emit)                  |
| `pnpm format`              | Format everything with Prettier             |
| `pnpm format:check`        | Fail if any file is not formatted (CI uses) |
| `pnpm test`                | Unit + component tests (Vitest, run once)   |
| `pnpm test:watch`          | Vitest in watch mode                        |
| `pnpm test:e2e`            | E2E smoke tests (Playwright, no database)   |
| `pnpm test:flows`          | E2E critical flows (needs local Supabase)   |
| `pnpm test:flows:restored` | The check after the restore drill (CI)      |

## Testing

- **Vitest** (`vitest.config.mts`) has three projects:
  - `unit` runs `src/**/*.test.ts` and `tests/unit/**/*.test.ts` (files Next.js requires in `src/`, such as the proxy) in Node.
  - `integration` runs `tests/integration/**/*.test.ts` against a real local Supabase (Postgres + Auth + PostgREST). It calls the API route handlers with real access tokens. The CI job "API isolation tests" starts the stack and sets `MZ_INTEGRATION=1` with the local URL and keys. Without them (for example on a machine without Docker) these tests are skipped. Run them with `pnpm test:integration`.
  - `components` runs `src/**/*.test.tsx` in jsdom with React Testing Library.
  - Put tests next to the code (`route.ts` → `route.test.ts`, or a module's `__tests__/`).
  - Tests get placeholder env values from the config. They never read `.env.local` or reach the Supabase project.
  - `server-only` is stubbed so server code can be tested.
- **Playwright** (`playwright.config.ts`, tests in `tests/e2e/`): Chromium for now.
  - Locally it starts `pnpm dev` on port 3100, or reuses one already running there.
  - With `CI=1` it runs `pnpm start` instead, so run `pnpm build` first.
  - One-time setup: `pnpm exec playwright install chromium`.
  - Next.js allows one `next dev` per project, so stop your own dev server first or start it with `pnpm dev --port 3100`.
- **Critical flows** (`playwright.flows.config.ts`, tests in `tests/flows/`): the journeys in requirements §22, run against a real local Supabase.
  - `business-day.spec.ts`, one journey through the UI:
    1. sign up, and confirm the email (read from the local stack's Mailpit)
    2. create the business on a Growth trial
    3. book a new customer from the calendar
    4. bill the appointment, and take the payment in cash
    5. find the payment in the sales report
    6. a customer books online on the business's site (`<slug>.localhost:3000/book`, signed out) for tomorrow, and the desk sees it in the calendar, marked as booked online
    7. check the trial on the subscription page
    8. sign out, and sign in again
  - The catalogue (a service, a stylist and her hours) is set up through the API. The setup screens have their own tests.
  - Booking must be later today, and billing waits for the appointment's day. So the test moves the business to a time zone where it is daytime when the test runs.
  - The CI job "E2E critical flows and restore drill" starts the stack, builds the app against it and serves it on port 3000, the Auth `site_url` the email links use. It needs Docker, so it doesn't run on dev machines.
  - The journey leaves its details in `.flows-state.json`. After it, the same job runs the restore drill:
    1. back up the database
    2. restore it into an empty stack and compare the two
    3. run `after-restore.spec.ts` against the copy: the readiness check passes; sign in, find the sale, and bill the next appointment, whose invoice takes the next number

    See [Backups](#backups).

  - Paying for a subscription comes with self-service billing (CR).
- **Tenant isolation** (§13.4 rule 9, the Phase 3 exit criterion) is covered three ways:
  - **pgTAP:** every tenant table, RLS and every function, as real users.
  - **The integration suite** (`tests/integration/tenant-isolation.test.ts`): two demo businesses whose members join through real invitations. It checks cross-business access through the API and PostgREST, header and cookie tampering, role escalation, read-only subscriptions, and suspended members and businesses.
  - **The route sweep** (`tests/integration/route-sweep.test.ts`, Phase 12B): finds every API route from the files and calls each method as someone signed out, with a forged token, as another business's owner sending this business's header, and as that owner in their own business with this business's record ids. Nothing may break (5xx), only the last may succeed (for its own data), no answer may show the business's records, and the records are unchanged afterwards. A new route is swept without being listed.
  - **Unit tests:** the guard, the request context and the proxy's header stripping.
- **Load tests** (k6, `tests/load/api.js`, Phase 12B): the four paths NFR-03 sets targets for, run at once at a steady rate:
  - slot search: the desk's free times for a service (p95 under 500 ms)
  - the booking portal on the business's own site: its offer (p95 under 400 ms) and free times (under 500 ms); each request comes from another address, as the portal's per-address limits count customers
  - the calendar: a week of the branch's appointments (p95 under 400 ms)
  - billing: a walk-in invoice, then its cash payment (p95 under 400 ms each)

  Fewer than 1% of requests may fail. `scripts/load/seed.mts` makes the data through the API: a made-up business with 4 staff, 6 services, 200 customers and an appointment an hour per staff member over the next 7 days. It writes `tests/load/.fixture.json` (git-ignored).
  - It refuses a Supabase or app that isn't on this machine, so it can't fill the dev or production project with test data.
  - The workflow "Load test" (`.github/workflows/load.yml`) builds the app against a local stack, seeds it and runs k6 (about 22 requests a second for 2 minutes). Run it by hand from the Actions tab (`duration` and `scale` inputs). Pull requests that change the load test run it for 1 minute. The k6 summary is uploaded as `k6-summary`.
  - It isn't a merge gate. A shared runner with the database on the same machine isn't production, so the numbers catch regressions (a slow query, a lock), not capacity.
  - With Docker and k6 on your machine: `pnpm supabase start`, build against the local stack, `pnpm start`, then `node --env-file=<local env> scripts/load/seed.mts` and `k6 run tests/load/api.js`. Use `--env LOAD_DURATION=5m --env LOAD_SCALE=3` for a longer, heavier run.
  - Against staging before launch (needs a person): make a business there by hand, and write its ids and its owner's token into the fixture. The seed refuses remote projects on purpose.

- **Security scan** (OWASP ZAP baseline, `.github/workflows/zap.yml`): weekly, by hand, and on PRs that change the headers. It spiders the signed-out pages of a local build (the platform, help, admin sign-in and a business's site) and fails on the rules in `.zap/rules.tsv` marked FAIL. See the [security checklist](docs/security-checklist.md#security-testing).
- What to test at each layer is in §30 of the requirements doc.

## Data fetching (TanStack Query)

`QueryProvider` (root layout) makes TanStack Query available to Client Components. Server Components fetch data directly and do not need it. Call our API with `apiFetch` from `@/lib/query`. It throws `ApiError` with the standard `code`, `status`, `details` and `requestId`. Queries retry network errors and 5xx up to twice and never retry 4xx. Mutations never retry. Devtools appear in `next dev` only.

## Formatting & git hooks

- **Prettier** formats code (`.prettierrc.json`: width 100, Tailwind classes sorted, also inside `cn()` / `cva()`). ESLint does not check formatting (`eslint-config-prettier`). Generated files and the requirements doc are excluded (`.prettierignore`).
- **Husky** hooks are installed by `pnpm install` (the `prepare` script):
  - `pre-commit` runs **lint-staged** on staged files: `eslint --fix --max-warnings=0` and `prettier --write` (`lint-staged.config.mjs`). Type checking runs in CI.
  - `commit-msg` runs **commitlint** (Conventional Commits; `commitlint.config.mjs`). The subject may start with a capital letter, e.g. `feat(env): Zod-validated config`.
- Set your editor to format on save with Prettier so the hook rarely has anything to change.

## Database (Supabase)

No Docker needed: local development uses a cloud Supabase **dev** project (`MakerZone`, ref `slfqgvoqxuamdtxnteye`, Mumbai). The CLI is a dev dependency, so always run it through `pnpm`.

**One-time setup**

```bash
pnpm supabase login      # opens the browser
pnpm db:link             # links the MakerZone dev project
```

Then copy `.env.example` to `.env.local` (git-ignored) and fill it in from _Project Settings → API Keys_ in the dashboard.

| Command              | Purpose                                                              |
| -------------------- | -------------------------------------------------------------------- |
| `pnpm db:new <name>` | New empty migration in `supabase/migrations/`                        |
| `pnpm db:push:dry`   | Show which migrations would be applied to the linked project         |
| `pnpm db:push`       | Apply pending migrations to the linked project                       |
| `pnpm db:types`      | Regenerate `src/types/database.ts` from the linked project           |
| `pnpm db:test`       | Run the pgTAP tests against a local stack (needs Docker; used by CI) |

**How to write migrations:** read [docs/database/migrations.md](docs/database/migrations.md) first. It covers naming, forward-only changes, the standard columns, the `updated_at` trigger, and the default privileges: no API role can reach a new table, sequence or function until its migration grants it. Every schema change (tables, RLS policies, functions, grants) is a migration file. Never change the schema by hand in the dashboard. The secret key is server-only.

**Schemas:** `public` (tenant tables, RLS, exposed via the Data API), plus `platform`, `audit` and `app_private`, which are not exposed. Extensions live in `extensions`.

**Database docs:**

| Page                                             | Covers                      |
| ------------------------------------------------ | --------------------------- |
| [schema.md](docs/database/schema.md)             | every table and its rules   |
| [erd.md](docs/database/erd.md)                   | relationships               |
| [rls-policies.md](docs/database/rls-policies.md) | who can read and write what |
| [migrations.md](docs/database/migrations.md)     | how to change the schema    |

**CI** applies every migration to a fresh local database (`supabase db reset`), runs the pgTAP tests in `supabase/tests/database/`, and checks that `src/types/database.ts` matches the schema.

## Environment variables

All variables are listed in [`.env.example`](.env.example) and validated with Zod in [`src/lib/env/schema.ts`](src/lib/env/schema.ts). `pnpm dev` and `pnpm build` stop with a list of every missing or malformed value, and they also stop if a `NEXT_PUBLIC_` name looks like a secret.

| Import                              | Use for                                                  | Where                                                                                |
| ----------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `publicEnv` from `@/lib/env/public` | `NEXT_PUBLIC_*` values (inlined into the browser bundle) | anywhere                                                                             |
| `serverEnv` from `@/lib/env/server` | secrets                                                  | server code only (`server-only`: importing it in a Client Component fails the build) |

ESLint blocks direct `process.env` reads in `src/` outside `src/lib/env/`. To add a variable: add it to the schema, map it in `public.ts` or `server.ts`, document it in `.env.example`, and set it in Vercel/GitHub for each environment.

## UI & theming

- **Components:** [shadcn/ui](https://ui.shadcn.com) on Radix (style `radix-nova`), generated into `src/components/ui/`. Add more with `pnpm dlx shadcn@latest add <name>`. Treat them as our own code.
- **Colours:** use the semantic Tailwind tokens (`bg-background`, `text-muted-foreground`, `bg-primary` …), never raw colours like `bg-zinc-900`, so light/dark and tenant branding work everywhere. Tokens live in `src/app/globals.css`: zinc neutrals, with cards (`bg-card`) above a slightly darker page.
- **Status colours:** `success`, `warning`, `info` and `destructive`. One token does the text, icon, tint (`bg-success/10`) and border (`border-success/40`), readable in both themes. Always with an icon or words. The focus ring (`--ring`) is not the tenant's colour, so a pale brand can't hide it. Link text is `text-link`, readable on cards in both themes; not `text-primary`.
- **Type:** Inter for text and headings, Geist Mono for codes (`next/font`, self-hosted).
- **Shared page parts** (`src/components/shared/`): `PageContainer` (one width scale), `PageHeader` (title, description, breadcrumbs, actions), `StatCard`, `StatusBadge`, `SearchInput`, `FilterTabs` (a filter in the URL), `Pagination` (page in the URL), `SectionCard` (a titled card on detail pages), `EmptyState`, `TableSkeleton` / `CardSkeleton`, `ConfirmDialog`, `ChoiceCard` (a radio or checkbox as a card). Tables use `src/components/ui/table.tsx` and plain selects `NativeSelect`. A page's main actions go in `PageHeader`; if they need the session, in their own small component inside `<Suspense>`. Pages that are mostly a form keep their cards to `max-w-3xl`, under a full-width header. See them all at `/ui-kit`.
- **Labels and formatters** that a server page needs go in a plain file (such as `_lib/labels.ts`), not in a `"use client"` one: there, the server only gets a reference, so labels come out empty and functions throw.
- **App shell** (`src/components/layouts/`): `AppShell` frames the workspace and the Super Admin portal: sticky top bar, a sidebar that folds to icons (remembered in the browser as `data-sidebar` on `<html>`, set before the first paint; style with `sidebar-collapsed:`) and a drawer below `md`. Workspace links come from `buildNavigation()`; add a new page's icon to `nav-icon.tsx`. The workspace also has search (Ctrl / Cmd + K: pages, and customers with `core.customer.view`), in-app notifications and the account menu.
- **Outside the workspace:** sign-in, onboarding and setup use `FocusShell`. A business's own site uses `SiteShell` (`src/app/sites/[slug]/_components/`), in its colour and with its name, never MakerZone's.
- **Dark mode:** `next-themes` (light / dark / system) via `ThemeProvider` in the root layout; `ThemeToggle` switches it.
- **Tenant branding:** `--primary` follows `--brand`. Wrap tenant-facing UI in `style={brandStyle(branding.primaryColour)}` (`src/lib/theme/brand.ts`). It sets `--brand` and points `--primary` at it for that subtree, validates the hex colour and picks readable text; invalid values fall back to the platform default.
- **Toasts:** `import { toast } from "sonner"` (the `<Toaster />` is already in the root layout).

## Project structure

Full layout in §28 of the requirements doc. Business logic lives **only** in `src/modules/*`.

| Folder                     | Holds                                                                                                                         | May import                                                            |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `src/app`                  | routes, layouts, route handlers (thin: parse, validate, call a module)                                                        | app, components, hooks, modules¹, registry, lib, config, types        |
| `src/components`           | `ui/` (shadcn), `shared/`, `layouts/`                                                                                         | components, hooks, modules¹, registry, lib, config, types             |
| `src/hooks`                | client hooks (TanStack Query wrappers)                                                                                        | hooks, modules¹, lib, config, types                                   |
| `src/modules/<name>`       | one module: `index.ts` (public API), `services/`, `repositories/`, `validations/`, `types.ts`, `permissions.ts`, `__tests__/` | its own files, other modules¹, registry, services, lib, config, types |
| `src/modules/registry.ts`  | every product module: key, dependencies, permissions, features, usage metrics, nav                                            | types                                                                 |
| `src/services`             | infrastructure adapters only (Razorpay, Resend, SMS, PDF …)                                                                   | services, lib, config, types                                          |
| `src/lib`                  | framework helpers: env, supabase clients, http, errors, logger                                                                | lib, config, types                                                    |
| `src/config` · `src/types` | constants · shared and generated types                                                                                        | config/types · types                                                  |

¹ Only through the module's public entries: `index.ts` (`@/modules/auth`) and, for server-only services, `server.ts` (`@/modules/auth/server`). Never import `@/modules/auth/services/…`. Keep `index.ts` client-safe (schemas, types), because forms import it.

`eslint-plugin-boundaries` enforces this table: `pnpm lint` fails on a disallowed import or on a file in `src/` outside these folders. To add a top-level folder, add it to `elements` in `eslint.config.mjs`.

**Module registry.** Registry keys are product modules (§4), not folders: `core` is built in `src/modules/core` and `src/modules/customers`. The registry checks itself when it loads (unknown or duplicate dependencies, hard-dependency cycles, key formats), so a bad entry fails the build. Fill in a module's `permissions`, `features`, `usageMetrics` and `nav` as you build it. Plans, prices and limits stay in the database.

**Permissions and system roles.** The registry's permissions follow the §15.2 matrix, written as letters (`customer: "VCUDEM"`). The seven system roles (Owner … Sales Executive) are in `src/modules/role-templates.ts`. After changing either file, run `pnpm db:catalog` to generate the catalogue sync migration. CI checks that it is up to date ([docs/database/migrations.md](docs/database/migrations.md)).

Module folders exist for the MVP modules. Add `salon/`, `clinic/`, `inventory/`, `ecommerce/` and `integrations/` in their phases.

## API errors & logging

**Route handlers** are wrapped in `route()` and validate input with the parse helpers (`@/lib/http`):

```ts
export const POST = route(async (request) => {
  const input = await parseJson(request, createCustomerSchema);
  return Response.json(await createCustomer(input), { status: 201 });
});
```

`route()` gives each request an ID (reusing a safe incoming `x-request-id`) and returns it in the `x-request-id` header. It logs one line per request and turns anything thrown into the standard error body:

```json
{
  "error": {
    "code": "QUOTA_EXCEEDED",
    "message": "…",
    "details": { "limit": 500 },
    "requestId": "…"
  }
}
```

**Errors.** Services throw `new AppError(code, { message?, details?, cause? })` from `@/lib/errors` for expected failures. `src/lib/errors/codes.ts` lists the codes and their HTTP status: 401, 402 (quota or read-only subscription), 403, 404, 409, 422 (`VALIDATION_FAILED`, with `details.issues`), 429 (rate limit only) and 500. A Zod error becomes `VALIDATION_FAILED`. Anything else becomes `INTERNAL`: the client gets a generic message and the request ID, and the real error and stack are logged. Next.js `notFound()` / `redirect()` pass through untouched.

**Logging.** Use `logger` from `@/lib/logger` (server only), never `console.*`. Lines are JSON in production and readable in `next dev`. Every line written during a request carries `request_id`, `method` and `route`, and `tenant_id` / `user_id` once the Guard sets them (`updateRequestContext`). Pass errors as `{ err }`. Fields named like `password`, `token`, `authorization`, `cookie` or `api_key` are redacted. `LOG_LEVEL` (default `info`) sets the lowest level written.

**`error` means someone should look.**

- Every `logger.error` line also goes to Sentry, tagged with:
  - `log` (the message);
  - the request (`request_id`, `route`, `method`);
  - `tenant_id`;
  - `error_code`, if the line has one.
- The user ID is never sent to Sentry.
- `route()` and `runAction()` report their 5xx errors this way.
- Log failures that fix themselves (a retry) at `warn`.

## Authentication

Supabase Auth with SSR cookies for the web, and `Authorization: Bearer <jwt>` for mobile and integrations (§19.1).

**Supabase clients** (`src/lib/supabase/`):

| File         | Function                                  | Use in                                                  |
| ------------ | ----------------------------------------- | ------------------------------------------------------- |
| `server.ts`  | `createSupabaseServerClient()`            | Server Components, Actions, Route Handlers              |
| `request.ts` | `createSupabaseClientForRequest(request)` | Route Handlers: Bearer token if sent, otherwise cookies |
| `browser.ts` | `createSupabaseBrowserClient()`           | Client Components                                       |

All of them act as the user, so RLS applies.

**Shared logic.** The forms (Server Actions in `src/app/(auth)/actions.ts`) and the API use the same Zod schemas (`@/modules/auth`) and services (`@/modules/auth/server`). `runAction()` gives Actions the same error model as `route()`.

**API:**

| Endpoint                            | Does                                                                 |
| ----------------------------------- | -------------------------------------------------------------------- |
| `POST /api/v1/auth/signup`          | creates the account; same answer for existing emails                 |
| `POST /api/v1/auth/login`           | sets cookies and returns the tokens (for Bearer clients)             |
| `POST /api/v1/auth/password/forgot` | always 202                                                           |
| `POST /api/v1/auth/password/reset`  | needs the session from the reset link                                |
| `POST /api/v1/auth/logout`          | ends this session (cookies, or the Bearer token's session); 204      |
| `POST /api/v1/auth/logout-all`      | ends every session of the user on all devices; 204                   |
| `GET /auth/confirm`                 | target of every email link; redirects only to same-site `next` paths |

**Password policy:** 10–72 characters, at least one letter and one number (`passwordSchema`, and Supabase's own settings).

**Session refresh.** `src/proxy.ts` (Next.js 16's name for middleware) runs before every page and API request:

- it refreshes an expired access token and writes the new cookies, uncached
- it gives each request an `x-request-id`

It does not authorise anything: routes and actions check access themselves. "Sign out everywhere" revokes all refresh tokens immediately. Access tokens already issued stay valid until they expire (at most 1 hour).

**Auth event log.**

- What is recorded in `audit.auth_events`: logins, failed logins, logouts (this device / everywhere), password reset requests, password changes, email verifications, two-step codes, authenticator changes and lockouts, with IP, user agent and request ID.
- How it is written: through `public.record_auth_event`, which only `service_role` can call. The server uses `src/lib/supabase/admin.ts`, so browsers cannot forge or flood events.
- A failed write is logged and never blocks sign-in.

**Supabase dashboard settings** (once per project; the local stack reads `supabase/config.jsonc`):

1. **Authentication → URL Configuration:**
   - Site URL = `NEXT_PUBLIC_APP_URL`
   - Redirect URLs: `<app URL>/**` (and `http://localhost:3000/**` on dev)
2. **Authentication → Sign In / Providers → Email:**
   - "Confirm email" on
   - minimum password length 10
   - "Letters and digits"
   - leaked-password protection on (Pro plan)
3. **Optional, recommended:** so email links work on any device, change the "Confirm signup" and "Reset password" templates to:
   - `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email`
   - `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password`

   The default links only work in the browser that started the flow.

### Two-step sign-in and sign-in monitoring (Task 11.9)

Business members can turn on an authenticator app (TOTP) for their account, and failed sign-ins pause signing in for a while (§26.1, CR). Code: `src/modules/auth/services/{mfa,sign-in-guard,security}.ts`; `src/app/(auth)/login/mfa/`; `src/app/(workspace)/settings/security/`; migration `20270110090000`.

- **Turning it on:** **`/settings/security`** (the **Security** link in the header). Scan the QR code or type the key, then enter a 6-digit code. Turning it off needs a code from this session (`aal2`). Both are recorded (`mfa_enrolled`, `mfa_removed`).
- **Signing in:** after the password, anyone with an authenticator goes to **`/login/mfa`** for a code, then on to where they were going. A workspace page opened before the code also goes there.
- **Enforced in the database,** because a password-only session (`aal1`) could call PostgREST directly:
  - `app_private.mfa_satisfied()` is true when the session is `aal2`, or the user has no verified authenticator.
  - Every table authenticated users can reach has a **restrictive** policy `mfa_verified` that requires it (and so does `storage.objects`). So an `aal1` session of someone with an authenticator reads nothing and writes nothing.
  - `app_private.user_permission_keys` raises `MZ030` for them, so every permission check refuses. The API answers `403 MFA_REQUIRED`.
  - **New tables must add the policy too.** pgTAP `000_rls_everywhere` fails otherwise:

    ```sql
    create policy mfa_verified on public.my_table as restrictive for all to authenticated
      using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));
    ```

- **Lockout:** 5 failed sign-ins for an email, or 20 from one IP, within 15 minutes pause signing in for 15 minutes (`SIGN_IN_LOCKOUT`). The count comes from `login_failed` rows in `audit.auth_events` (`login_failures`, service_role only). A refused attempt is logged and recorded as `login_locked`. If the check itself fails, sign-in goes on.
- **Activity:** the Security page lists your sign-ins, failures, lockouts and authenticator changes over the last 30 days, with IP and browser (`my_sign_in_activity`).
- **Users page:** a **Two-step sign-in** column shows who has it on (`member_security`, `business_admin.user.view`).
- **Later (ENT):** a business setting that requires it for every member, and alerts on bursts of failures.
- **Tests:** pgTAP `091_tenant_mfa` and `000_rls_everywhere`; `tests/integration/tenant-mfa.test.ts` (real TOTP codes); unit and component tests.

## Creating a business (provisioning)

`POST /api/v1/tenants` (signed in) creates a business with `public.provision_tenant()`. Everything happens in **one transaction**, so a failure leaves nothing behind:

- the tenant, its settings, branding and onboarding progress
- a default "Main" branch
- the caller as the active Owner with every branch
- all system roles with their permissions
- a trial on a public plan (default Starter, 14 days)
- the entitlements
- a `tenant.provisioned` outbox event and an audit row

Rules:

- A user can own at most `tenants.max_owned_per_user` open businesses (platform setting, default 5).
- `GET /api/v1/tenants/slug-availability?slug=` returns `available`, `taken`, `reserved`, `format` or `required`. The slug rules live in one database function, `app_private.slug_problem()`.
- Database errors map to API errors with `toAppErrorFromDatabase()` (`src/lib/supabase/errors.ts`). A taken slug is a 409 on `slug`, and a failed check is a 422 on its field.

## Invitations

**API** (business chosen with `X-Tenant-Id` or the web switcher, see below; the database re-checks every permission):

| Endpoint                               | Does                                                                |
| -------------------------------------- | ------------------------------------------------------------------- |
| `GET /api/v1/invitations`              | list (`business_admin.user.view`)                                   |
| `POST /api/v1/invitations`             | invite `{ email, roleIds, branchIds, allBranches }` (`user.create`) |
| `POST /api/v1/invitations/{id}/resend` | new link, old one stops working; at most once a minute, 10 times    |
| `DELETE /api/v1/invitations/{id}`      | revoke (`user.delete`)                                              |
| `POST /api/v1/invitations/preview`     | `{ token }`: business, inviter, status; no session needed           |
| `POST /api/v1/invitations/accept`      | `{ token }`: join; the signed-in, confirmed email must match        |

**Rules** (`supabase/migrations/*_invitations.sql`, enforced in the database, §15.1):

- Invited roles must belong to the business and can never include Owner (ownership is transferred).
- An inviter can't grant permissions they don't have.
- A branch-scoped inviter can only invite into their own branches.
- An existing member can't be invited again.
- Only one invitation per email can be pending at a time.

**Token:** a random 32-byte token. Only its SHA-256 hash is stored. The email link is `<app>/invitations/accept#token=…`. The part after `#` never reaches a server, so tokens stay out of logs. The accept page moves it to `localStorage` (cleared once used), so sign-up and email confirmation can happen in between.

**Email:** `src/services/email` (Resend REST API). Set `RESEND_API_KEY` and `EMAIL_FROM` (a domain verified in Resend). Without a key, `next dev` writes the email, including the link, to the log, and other environments fail to send. If sending fails, the invitation still exists (`emailSent: false`), so it can be resent.

## Workspace

- **`/`:** signed in → `/dashboard`; signed out → a short welcome with Sign in and Create your business. The old UI-kit preview is at `/ui-kit`.
- **Workspace pages** live in `src/app/(workspace)/`:
  - **Layout:** the shared `AppShell`: a top bar (business/branch switcher, search, notifications, theme, account menu) and a sidebar.
  - **Page guard:** each page starts with `requireWorkspacePage(path)`. Signed out goes to `/login?next=…` and back; a user with no business goes to `/onboarding`.
- **Navigation** comes from the module registry:
  - each module lists its pages as `nav: [{ label, href, permission }]`
  - `buildNavigation()` (`@/modules/tenants`) shows a page when its module is available (core modules always; others when paid for and turned on) and the user holds the permission
  - add a module's pages to its `nav` as they are built
  - pages check access again; hiding a link is not security
- **`/onboarding`:** steps 2, 3 and 5 of the §8.A wizard: business type, details, booking-page address and a plan for the free trial (`list_trial_plans()`). Creating the business (`provision_tenant`) makes it active and opens the setup wizard.

## Setup wizard

The rest of the 10 onboarding steps (§8.A) are pages under `src/app/setup/`. Owners and anyone with `business_admin.settings.update` can use them.

| Page              | Step                                                                              | Saves through                                           |
| ----------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `/setup/modules`  | 4: modules, suggested per business type; required modules are added and explained | `set_enabled_modules()` (hard dependencies, plan check) |
| `/setup/branch`   | 6: first branch: address, phone, GSTIN, opening hours                             | `update_branch()`                                       |
| `/setup/team`     | 7: invite people (optional)                                                       | `create_invitation()`                                   |
| `/setup/branding` | 8: app name, colours, theme (optional; logo upload comes in 5.9)                  | `update_tenant_branding()`                              |
| `/setup/domain`   | 9: shows `<slug>.<platform domain>`; own domains in Settings → Domains            | nothing                                                 |
| `/setup/settings` | 10: time zone, currency, tax mode, invoice prefix, booking rules                  | `update_tenant_settings()`                              |

- **Progress:** `public.onboarding_progress.steps` holds `done` or `skipped` per step, written by `complete_onboarding_step()`. Once all 10 steps have an entry, `completed_at` is set and audited.
- **Resuming:** `/setup` opens the first unfinished step. "Finish later" goes to the dashboard, which shows a **Finish setting up** checklist until the wizard is complete.
- **Writes:** settings, branding and module choices are no longer written to the tables directly. They go through these functions, which check permissions and audit every change.
- **Code:** step definitions, suggestions and form schemas are in `src/modules/tenants/onboarding.ts`; the services are in `src/modules/tenants/services/onboarding.ts`.

## Business profile and settings

`/settings/business` (in the nav under Business Administration) edits the business profile (FR-BA-02) and settings (FR-BA-11). Members with `business_admin.settings.view` can see it; `business_admin.settings.update` is needed to save.

| Endpoint                          | Does                                                                                                                             |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/business`            | `{ profile, settings }` of the active business                                                                                   |
| `PATCH /api/v1/business`          | profile: legal / display name, business type, PAN, contact email and phone, address. The booking-page address is fixed           |
| `PATCH /api/v1/business/settings` | time zone, currency, language, date format, week start, financial year, tax mode, invoice prefix and yearly reset, booking rules |

- **Writes:** both go through `update_tenant_profile()` / `update_tenant_settings()`. These check permissions, need an active business, and record before/after in the audit log.
- **GSTIN:** set per branch (each state registration is separate), not on the profile.

## Branches page

`/settings/branches` (FR-BA-04) uses the same services as `/api/v1/branches`:

- **List:** shows the plan's branch usage; "Show inactive" includes deactivated branches.
- **Add:** `/settings/branches/new`. Needs `branch.create` and access to all branches. It is blocked at the plan's branch limit.
- **Edit:** `/settings/branches/<id>` covers name, code, contact, GSTIN (the state code is taken from it), time zone and opening hours. Branch managers can edit only their own branches.
- **Status:** make default, deactivate (with confirmation) and reactivate. These are business-wide actions. The default branch can't be deactivated; make another branch the default first.
- **Opening hours:** the editor (`src/app/_components/working-hours-fields.tsx`) is shared with the setup wizard and keeps extra shifts that were saved through the API.

## Users page

`/settings/users` (FR-BA-06):

- **Members:** name, email, roles, branch scope and last sign-in, from `list_members()`. That function is the only way members see each other's emails. Needs `business_admin.user.view`.
- **Invite:** email, one or more roles, and all branches or chosen ones. A branch-scoped inviter can only give their own branches. Blocked at the plan's user limit.
- **Pending invitations:** Resend (`user.create`, at most once a minute) and Cancel (`user.delete`).
- **Deactivate / reactivate:** through `set_member_status()`. It needs `business_admin.user.delete` with all branches, and never applies to the owner or yourself. Access ends at once; roles and branches are kept. Reactivating checks the user limit (MZ016 → `402 QUOTA_EXCEEDED`).

| Endpoint                          | Does                                                                    |
| --------------------------------- | ----------------------------------------------------------------------- |
| `GET /api/v1/members`             | members of the active business (`?includeRemoved=true`)                 |
| `PATCH /api/v1/members/{id}`      | `{ status: "suspended" \| "active" }`                                   |
| `PUT /api/v1/members/{id}/access` | `{ roleIds, allBranches, branchIds? }`: replaces roles and branch scope |
| `GET /api/v1/roles`               | roles with permissions and member counts (`role.view`)                  |

## Roles and access

- **`/settings/roles`** (FR-BA-07): every role, each with what it allows, grouped by module. System roles come with MakerZone and can't be changed. Custom roles are below.

- **Edit access** on the users page changes a member's roles and branches through `update_member_access()`. It uses the invitation rules:
  - at least one role
  - never the Owner role (MZ007)
  - nobody grants permissions they don't hold (42501)
  - all branches, or at least one active branch (MZ011)

  The owner's and your own access can't be changed (MZ015). Changes are audited as `member.access_changed`.

- The invite and edit dialogs offer only roles the editor may give.

### Custom roles (Task 11.8)

A business makes roles of its own from the permission catalogue (FR-BA-07/08). It can start from scratch, or from a copy of any role. Code: `src/modules/tenants` (`roles.ts`, `services/roles.ts`); `src/app/(workspace)/settings/roles/`; migration `20270109090000`.

| Endpoint                    | Does                                                                                                           | Permission                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `GET /api/v1/roles`         | `{ data }`: every role with its permissions and member count; system roles first                               | `business_admin.role.view`   |
| `POST /api/v1/roles`        | `{ name, description?, permissions: [{ key, scope? }] }`: adds a custom role (201 with `id`)                   | `business_admin.role.create` |
| `PATCH /api/v1/roles/{id}`  | `{ name?, description?, permissions? }`: changes it; the permissions are replaced (204)                        | `business_admin.role.update` |
| `DELETE /api/v1/roles/{id}` | deletes it once nobody holds it (204)                                                                          | `business_admin.role.delete` |
| `GET /api/v1/permissions`   | `{ data }`: the catalogue, each with `ownScope` (can be limited to their own records) and `held` by the caller | `business_admin.role.view`   |

- **Rules** (`create_role`, `update_role`, `delete_role`):
  - Names are 1–100 characters and unique in the business whatever their case, system roles included. Descriptions are up to 500 characters.
  - A role needs at least one permission, each from the catalogue and listed once.
  - `scope: "own"` limits a permission to the member's own records. It's offered only where a system role uses it, as that's where the services enforce it: staff profiles, staff leave, commissions and message templates.
  - At most 30 custom roles per business.
- **Nobody grants what they don't hold** (§15.1). Each permission added to a role, or widened from own to all, must be one the editor holds. Permissions the role already has may stay, and may be taken away. The editor greys out what can't be added, and a copy leaves those permissions out.
- **Changes apply at once** to everyone holding the role: permissions are read from the roles on each request.
- **System roles** can't be changed or deleted (409). Copy one instead.
- **Deleting** is refused (409) while a member holds the role (invited, active or suspended) or a pending invitation offers it. Removed members' links to it are deleted with it.
- **Audit:** `role.created`, `role.updated` (before and after) and `role.deleted`, each with the name and permissions.
- **Who:** Owner and Business Admin (`business_admin.role.*`). Custom roles are given from the users page, like system roles.
- **Tests:** pgTAP `090_custom_roles`; `tests/integration/custom-roles.test.ts`; unit and component tests.

## Modules page

`/settings/modules` (FR-BA-09, §17) lists every sellable and add-on module as **On**, **Available in your plan** or **Not in your plan**.

- **Turn on:** also turns on what the module needs (registry `requires`); the card says which.
- **Turn off:** refused while an active module needs it ("Needed by …"; `409`). It is confirmed in a dialog, and data is kept.
- **Navigation** follows straight away (`refresh()`).
- Writes go through `set_enabled_modules()`. It checks `module.manage` with all branches and the plan, adds the hard dependencies the database knows (Super Admin may have changed them), and audits.

| Endpoint                      | Does                                                                  |
| ----------------------------- | --------------------------------------------------------------------- |
| `GET /api/v1/modules`         | each product module: `state`, `requires`, `neededBy` (`module.view`)  |
| `PATCH /api/v1/modules/{key}` | `{ enabled }`, returns `alsoOn` and the enabled set (`module.manage`) |

## Subscription page

`/settings/subscription` (FR-BA-10, view only at MVP) needs `business_admin.subscription.view` and stays readable when the subscription has lapsed. It shows:

- the plan and its price (GST-exclusive), status and key dates (trial end, renewal, grace / read-only end)
- included modules and add-ons
- usage against every limit (the shared `UsageMeter`; custom limits are marked)
- the public plans for comparison
- the latest changes, with a link to [the full history](#subscription-history-task-98)

Data comes from `subscription_overview()`, because plans and prices live in the `platform` schema, which the API doesn't expose. It is also available as `GET /api/v1/subscription`. Plan changes go through support until self-service billing (CR).

## Payment provider (Razorpay)

Businesses pay for their subscription themselves through Razorpay (§16.3, Phase 9). Task 9.1 laid the ground: the adapter, the webhook endpoint and the provider's plans. Task 9.2 adds checkout, activation and the Pay button on the subscription page (below). Super Admin can still assign plans by hand.

- **Adapter:** `src/services/payments` (`razorpay.ts`, plain `fetch`, no SDK). Routes reach it through `@/modules/subscriptions/server`.
  - `PaymentProvider`: `createPlan`, `createSubscription`, `fetchSubscription`, `cancelSubscription`, `listCharges`, `fetchPayment`, `refund`, `listRefunds`, `verifyCheckout`. Stripe can come later behind the same interface.
  - `WebhookReceiver`: `verify` (the HMAC-SHA256 of the raw body) and `parse` (the event, with its subscription and payment).
  - Amounts are in paise, as Razorpay counts them. Its errors come back as `PaymentProviderError` (`status`, `code`, `field`).
- **Configuration:** `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`, set together (`rzp_test_…` outside production). Without them there is no provider. `RAZORPAY_WEBHOOK_SECRET` is the secret you give the webhook in Razorpay; without it, the endpoint answers 404.
- **Plans per charge:** a Razorpay subscription charges one Razorpay plan's amount every cycle. A business pays its plan, its add-on modules and GST, so its charge is its own. `ensureProviderPlan(provider, { cycle, amountMinor, currency })` finds the plan for that charge in `platform.provider_plans`, or creates it at Razorpay ("₹1,178.82 a month") and saves it. Razorpay plans can't be changed, so a new amount is a new plan. Two requests at once: the first plan saved is the one used.
- **Webhooks:** `POST /api/webhooks/razorpay`. Point a Razorpay webhook at `https://app.<domain>/api/webhooks/razorpay`. Each delivery:
  1. is refused if over 256 KB, if the signature doesn't match (401) or if it isn't an event (422);
  2. is refused if its signed `created_at` is more than 72 hours old: Razorpay stops retrying after 24, so it would be a replay;
  3. is stored in `webhook_events` once per event id. An event already handled or ignored just gets its 200 again;
  4. is handled by its event type's handler, then marked `processed`. Types without a handler, and events a handler finds aren't ours, are marked `ignored`. Handled: `subscription.charged` (9.2), `subscription.pending`, `halted`, `cancelled` and `completed` (9.3), and `subscription.authenticated` (9.4).
  - A failing handler marks the event `failed` (`attempts`, `last_error`) and the answer is 500. Razorpay retries anything but 2xx for 24 hours, so the event runs again. Handlers must be idempotent and key on Razorpay's ids. What is still missed after that is caught by the [reconciliation](#reconciliation-with-razorpay-task-96).
  - Razorpay waits 5 seconds for an answer, so handlers must stay quick.
- **Tests:** `razorpay.test.ts` (signatures, parsing, API calls), `webhooks.test.ts`, `provider-plans.test.ts`, the route, pgTAP `066_payment_provider` and `tests/integration/payment-webhooks.test.ts`. Nothing calls Razorpay in tests.

### Subscribing online (Task 9.2)

| Endpoint                                      | Does                                                                          | Needs                 |
| --------------------------------------------- | ----------------------------------------------------------------------------- | --------------------- |
| `GET /api/v1/subscription/quote?plan=&cycle=` | what the plan costs each cycle: plan, add-ons kept, GST, total                | `subscription.view`   |
| `POST /api/v1/subscription/checkout`          | `{ planKey, billingCycle }` → what Razorpay Checkout opens with               | `subscription.manage` |
| `POST /api/v1/subscription/checkout/verify`   | `{ subscriptionId, paymentId, signature }` from Checkout → `pending` / `paid` | `subscription.manage` |

All three work while the subscription has lapsed, so a business can pay to come back. Without Razorpay keys, checkout answers 404 `FEATURE_DISABLED` ("Paying online isn't set up yet").

1. **Price.** `start_subscription_checkout` prices the choice in the database: the plan's current price for the cycle, the add-on modules the business has (those the new plan doesn't include) at their current prices, and GST (`billing.gst_rate_percent`). It saves a pending `subscription_changes` row with those lines. Only public, active, non-custom plans with a price can be bought. The browser never sends an amount.
2. **Razorpay.** The app finds or makes the Razorpay plan for that total (`ensureProviderPlan`), creates a Razorpay subscription (120 monthly or 10 yearly cycles, notes `tenant_id` and `change_id`), and attaches it to the change (`attach_checkout_subscription`, service role).
   - The same choice again within a day returns the same checkout, so a reload or a second click doesn't make a second Razorpay subscription.
   - A different choice abandons the pending one and cancels its Razorpay subscription.
3. **Pay.** The page opens Razorpay Checkout on that subscription. `verify` checks Checkout's signature so the page can say "payment received". It changes nothing.
4. **Activate.** Razorpay sends `subscription.charged`. `apply_subscription_payment` (service role, one transaction):
   - The first payment of a checkout puts the business on that plan and cycle: the live subscription becomes `active` for the period Razorpay charged (a trial ends, grace and read-only clear), or a new one starts after expiry. The plan and add-on items take the checkout's prices.
   - Later payments of the same Razorpay subscription renew the period. It only ever moves forward.
   - Each payment is recorded once in `subscription_payments` (unique per Razorpay payment id), so a repeated webhook is a `duplicate`. Then: a `payment_received` history event, an audit entry, entitlements recomputed, and an in-app "Payment received" for the owners.
   - A charge for a Razorpay subscription we didn't make is ignored. A payment after the subscription ended is recorded without reactivating it.
   - If the business paid through an earlier Razorpay subscription, that one is cancelled.

**Decisions:**

- The first charge is taken at once: a business still in its trial gives up the days left.
- A business that pays online and renews changes plan as described in [Task 9.4](#changing-plan-and-cancelling-task-94). Past due, or after the period, the owner pays again: the new Razorpay subscription replaces the old one.
- Each payment gets a GST tax invoice, as described in [Task 9.5](#gst-invoices-and-credit-notes-task-95).

Tests: `checkout.test.ts`, `subscription-payments.test.ts`, pgTAP `067_subscription_checkout` and `tests/integration/subscription-checkout.test.ts` (checkout → signed webhook → on Growth, with a stand-in for Razorpay).

**The subscription page** (`/settings/subscription`):

- **Who sees Pay:** owners (`subscription.manage`) see **Choose a plan** when Razorpay is configured, or **Change plan** when the business already pays online (Task 9.4). Otherwise the plans are listed with what to do instead (contact support, or ask the owner).
- **Status:** a trial shows the days left. Active shows "Renews on" (Razorpay), "Paid until" (paid by hand), "Ends on" (cancelled), or the plan it changes to and when (a scheduled change). Past due says the renewal failed and Razorpay will try again. Grace, read-only, suspended and expired say what still works and how to pay.
- **Choosing:** Monthly or Yearly, then the plan. The price comes from the quote endpoint: each line, GST and the total per cycle. A trial business is told that paying ends the trial.
- **Paying:** **Pay ₹…** starts the checkout and loads `checkout.js` (only then). It opens Razorpay Checkout on our subscription, with the business name and the owner's email filled in.
  - If a payment fails, Checkout stays open so the owner can try another way. Closing it lets them start again.
  - After paying, the page sends Razorpay's response to `verify`, with our subscription id, since the signature is checked against it. It asks every 3 seconds, up to 10 times, until the webhook has applied the payment, then reloads the page's data. If the webhook is slower, it says the plan updates within a few minutes.
- **Payments:** the last 12 payments, with date, amount (GST included), method, paid-until date and the GST invoice (Task 9.5). Then refunds of upgrade credits, with where each one is and its credit note.
- **Security headers:** with Razorpay configured, the CSP allows Checkout's script, frame and calls, and `Cross-Origin-Opener-Policy` becomes `same-origin-allow-popups` for payment popups. See [the security checklist](docs/security-checklist.md#xss).
- **Before going live:** Razorpay doesn't publish the origins Checkout needs. Make one test-mode payment on staging with the browser console open (see the deploy runbook).

### Renewals and the lifecycle (Task 9.3)

A subscription moves through its statuses (§16.2) in two ways: Razorpay's webhooks, and a scheduled job. Each move is one transaction. It sets `status_changed_at`, writes a history event and an audit entry (`subscription.status_changed`, with the source), recomputes entitlements, and tells the owners in the app and by email. Each message is sent once.

| From                   | To          | When                                                                                    |
| ---------------------- | ----------- | --------------------------------------------------------------------------------------- |
| `trialing`             | `expired`   | the trial ends unpaid                                                                   |
| `active`, cancelled    | `expired`   | the period ends                                                                         |
| `active`, paid by hand | `grace`     | the period ends (nothing renews it); grace runs from the period end                     |
| `active`, Razorpay     | `past_due`  | `subscription.pending` (a renewal charge failed), or no renewal 2 days after the period |
| `active` / `past_due`  | `grace`     | `subscription.halted` (Razorpay's retries used up), or still past due 10 days after     |
| `grace`                | `read_only` | `grace_days` (7) later                                                                  |
| `read_only`            | `suspended` | `read_only_days` (30) later                                                             |
| any of these           | `active`    | a payment (`subscription.charged`, Task 9.2)                                            |

- **Cancelled at Razorpay** (`subscription.cancelled`, or `completed` after the last cycle): the subscription stays active and is flagged `cancel_at_period_end`. It ends with the period, and the owners are told when.
- **Out of order:** a `pending` or `halted` event older than the last recorded payment changes nothing (`stale`). An event for a Razorpay subscription we don't have (a replaced or abandoned one) is ignored.
- **Reminders:** 3 days before a trial ends, and 7 days before a plan paid by hand ends.
- **Modules** (`tenant_entitlements.valid_until`) follow the same dates, so nothing is lost between runs. An active subscription keeps them through the period plus its leeway: 2 days for Razorpay, the grace days when paid by hand, none once cancelled. Past due keeps them 10 days past the period. Grace and read-only keep them to their end.
- **The job:** `GET /api/internal/subscriptions/lifecycle` with `Authorization: Bearer $CRON_SECRET`, **hourly**. It answers `{ moved, reminded, reconciliation, stopped, refunds, invoices, usageAlerts }` (`stopped` and `refunds`: Task 9.4; `invoices`: Task 9.5; `reconciliation`: Task 9.6; `usageAlerts`: Task 9.7). Running it more often, or twice at once, is harmless. A subscription long overdue goes through several steps in one run. Between runs, access already applies the end dates (`effectiveSubscriptionStatus`). Without `CRON_SECRET` the route returns 404, except under `next dev`.

Tests: `lifecycle.test.ts`, the route's test and pgTAP `068_subscription_lifecycle` (each transition, at chosen times).

Tests: `pay-for-plan.test.tsx` (price, Checkout options, confirmation, retry, errors), `online-payments.test.ts` and `security-headers.test.ts`.

### Changing plan and cancelling (Task 9.4)

Razorpay can't change the plan of a subscription paid by UPI or e-mandate. So every change is a new Razorpay subscription that replaces the old one. The quote and checkout (above) now say what `kind` of change a choice is:

| Kind        | When                                                                                  | What happens                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `upgrade`   | paying through Razorpay, period running, a plan ranked higher (`platform.plans.sort`) | Starts now, charged in full. The unused part of the last payment is refunded once the new plan is charged (`creditEstimate`). |
| `scheduled` | the same, choosing a lower plan, the other billing cycle, or a cancelled plan to keep | Starts when the paid period ends (`startsAt`). The owner authorises the payment now; nothing is charged until then.           |
| `subscribe` | anything else: a trial, a plan paid by hand, past due, lapsed                         | As in 9.2: starts now, charged in full.                                                                                       |
| `current`   | the plan and cycle the business has                                                   | Refused (409).                                                                                                                |

- **Usage:** a plan whose limits are below what the business uses now (users, branches, customers, products, storage; with its overrides and quota packs) is refused with 409 and `details.overLimits` (`[{ metric, name, used, limit }]`). The quote lists the same as `overLimits`. Nothing is deleted to fit.
- **Upgrade credit:** the unused share of the period's payment, times `billing.upgrade_credit_percent` (a Super Admin setting, 100 by default), less refunds already made from that payment. Nothing under ₹1.
  - `apply_subscription_payment` records it in `subscription_refunds` when the upgrade is paid, and the webhook sends it straight away.
  - The refund carries our id in its notes, and the sender looks for it at Razorpay first, so a crash never refunds twice.
  - A refused refund is retried hourly. After 8 attempts it is `failed` and audited (`subscription.refund_failed`) for a person to look at. The owners are told when it is sent.
- **Scheduled change:** the authorisation is recorded by `verify` (it answers `scheduled`) or by the `subscription.authenticated` webhook, whichever comes first (`confirm_scheduled_change`, once). Then:
  - the current Razorpay subscription is told to stop at its cycle end;
  - an earlier scheduled change is cancelled, and a cancelled plan is no longer cancelled;
  - the owners are told when the new plan starts.
  - The new subscription's first charge (`subscription.charged`) puts the business on the plan. Choosing again before then keeps the authorised change until the new one is authorised.
- **Cancel:** `POST /api/v1/subscription/cancel` (`subscription.manage`, active plans) → `{ endsAt }`. Everything works until the period ends, and nothing is refunded. Pending changes go, and Razorpay is told not to renew. Cancelling again changes nothing.
- **Resume:** `POST /api/v1/subscription/resume` undoes the cancellation of a plan paid by hand. Razorpay can't renew a subscription told to stop, so a plan paid online is kept by choosing it again: a scheduled change from the period end. Resume answers 409 there.
- **Telling Razorpay:** cancelling and stopping renewals are best effort. `subscriptions.provider_cancel_requested_at` records that Razorpay was told, or ended the subscription itself. The hourly lifecycle job sends what is still owed (`stopped`) and the refunds due (`refunds`). Razorpay's own `cancelled` or `completed` event for a subscription we stopped is expected and changes nothing.
- **On the page:** the plan the business is on is marked **Your plan**. Choosing another follows the quote:
  - **Upgrade: pay ₹…**, with about how much comes back for the unused days;
  - **Change on (date)**: the owner authorises the payment now; nothing changes until then. Afterwards the status line names the next plan and its price;
  - the plan the business is on offers nothing to buy, and a plan it has outgrown lists what is over its limits instead of a button.
  - **Cancel plan** (owners, active plans) asks first: the end date, nothing refunded, and a scheduled change that won't happen. **Undo the cancellation** appears for a plan paid by hand; for one paid online, the status line says to choose a plan to keep it.

Tests: `manage-plan.test.tsx` and `pay-for-plan.test.tsx` (the page), `online-payments.test.ts`, `plan-changes.test.ts`, `provider-subscriptions.test.ts`, `checkout.test.ts`, `subscription-payments.test.ts`, the lifecycle route's test and pgTAP `069_subscription_plan_changes`.

### GST invoices and credit notes (Task 9.5)

The platform issues a GST **tax invoice** for every subscription payment received and a **credit note** for every refund sent (an upgrade's credit). They are kept in `subscription_invoices` (one table, `kind` `invoice` or `credit_note`), separate from the businesses' own invoices (§25 D3).

- **Who issues them:** `issue_subscription_invoices()` (service role). The `subscription.charged` webhook calls it after recording the payment and sending any refund, and the hourly lifecycle job calls it again (`invoices` in its answer), so nothing is missed if a call fails. It issues the oldest first, and holds a lock, so two callers at once never invoice a payment twice or skip a number.
- **The platform's details first:** nothing is issued until a Super Admin sets the four settings (Super Admin → Settings): `billing.seller_legal_name`, `billing.seller_gstin`, `billing.seller_address` and `billing.sac_code`. Until then payments wait (the job logs a warning with how many) and the page shows "Being prepared". `support.email` and `support.phone` are printed when set.
- **Numbers:** one gap-free series per kind and financial year (April to March, India time): `MZ/26-27/00001` for invoices, `MZCN/26-27/0001` for credit notes. Both stay within GST's 16 characters.
- **Amounts:** the invoice's lines are the checkout's (the plan, then each add-on module, GST-exclusive), when the payment is the amount priced at checkout. Any other amount is one line, with GST worked back from what was paid. A ₹0 payment gets no invoice. A credit note is the refund, with GST worked back at its invoice's rate.
- **Place of supply:** the state of the business's GSTIN (its default branch's, else another branch's), else its default branch's state, else the platform's own. In the platform's state (the first two digits of its GSTIN): CGST + SGST, each half; in another state: IGST. A credit note keeps its invoice's place of supply, parties and rate.
- **Snapshots:** each document stores the seller, the buyer (legal name, address, email, phone), the buyer's GSTIN, the lines and the amounts as issued. Later changes to the business or the settings don't change it. Documents are never updated or deleted, and only the server writes them.
- **PDF:** `GET /api/v1/subscription/invoices/{id}/pdf` (`subscription.view`, also while the subscription has lapsed; `?download=1` saves it). It is drawn from the snapshot on each download (`src/modules/subscriptions/pdf`, Noto Sans as for business invoices): the seller with its GSTIN, the business with its GSTIN, the lines with the SAC code and the period paid for, CGST/SGST or IGST, the amount in words, and how it was paid or refunded.
- **On the page:** the Payments table links each payment's invoice, and each refund its credit note.

**Before going live:** set the four settings, with the SAC code your CA confirms for the subscription (998315 and 997331 are the usual candidates for software as a service). GST law and its formats are the CA's to check (§25 risks).

Tests: `invoices.test.ts` (issuing, reading, real PDF renders), `online-payments.test.ts`, `subscription-payments.test.ts`, the lifecycle route's test, `settings.test.ts` and pgTAP `070_subscription_invoices` (numbering, place of supply, amounts, credit notes, snapshots, access).

### Reconciliation with Razorpay (Task 9.6)

Webhooks can be missed: an outage longer than Razorpay's 24 hours of retries, or a webhook URL or secret set wrong. So the hourly lifecycle job also asks Razorpay about the subscriptions that matter, and does what the missed webhooks would have done. It uses the same functions, which are all idempotent, so a webhook arriving late changes nothing more.

- **What is checked** (`provider_subscriptions_to_check`):
  - the Razorpay subscription of each live subscription paid online;
  - checkouts not paid yet, pending or abandoned, from the last 30 days (a payment link can be paid just as another checkout replaces it);
  - scheduled changes whose start, their first charge, was in the last 30 days.
- **How often:** each one about once a day (20 hours apart). Checkouts from the last 2 days are checked every hour, starting 15 minutes after they were made, so an owner who paid isn't kept waiting long. Each run checks up to 25 (`RECONCILE_LIMIT`), 4 businesses at a time. That is 600 a day, recent checkouts first, then the longest unchecked. When more are due, the run's `more` is `true`; if that stays true run after run, raise the limit.
- **What it does:**
  - **Missed payments:** when Razorpay's `paid_count` is above the payments recorded, it lists the subscription's paid invoices (`GET /invoices?subscription_id=`). Each payment not recorded is fetched and, if captured, applied oldest first for the cycle its invoice covers (`apply_subscription_payment`). Then come the usual follow-ups: the replaced subscription is cancelled, an upgrade credit refunded, the GST invoice issued.
  - **Missed authorisation:** a scheduled change that Razorpay reports `authenticated` is confirmed (`confirm_scheduled_change`).
  - **Missed status change:** a live subscription that Razorpay reports `pending`, `halted`, `cancelled` or `completed` gets that event (`apply_subscription_event`). The event is dated just before Razorpay was asked, so a payment made since keeps it from applying.
- **Logs:** a missed payment is logged as an error (`missed subscription payment applied`, so it reaches Sentry), since someone should find out why its webhook didn't arrive. Other missed events are warnings, as is a check that failed (`subscription not reconciled`). A failed check is retried about 2 hours later. Each run logs `subscription reconciliation run` with its counts.
- **Kept:** `platform.provider_subscription_checks` (service role only) records when each Razorpay subscription was last checked, what Razorpay said (`provider_status`, `paid_count`) and the last error.
- **Usage needs none:** the plan's "daily reconciliation of gauges" (§8.B) has nothing to correct. Users, branches, customers, active modules and storage are counted live from their tables (`current_usage`). Appointments per month is a counter, but a trigger keeps it in the same transaction as each booking, and appointments are never deleted.

Tests: `reconciliation.test.ts`, `razorpay.test.ts` (`listCharges`, `fetchPayment`), `subscription-payments.test.ts`, the lifecycle route's test and pgTAP `071_subscription_reconciliation` (what is due, and when again).

### Usage alerts and upgrade prompts (Task 9.7)

The limits are already enforced where things are added ([Usage and plan limits](#usage-and-plan-limits)), and a downgrade below what the business uses is refused (Task 9.4). This task tells the business when it gets close, and shows the way to a bigger plan.

- **Levels:** `warning` at the soft limit (80% of the hard limit in the seeded plans) and `at_limit` at the hard limit. The strictest limit across the entitlements applies, as in the guard. A limit of 0 (something the plan doesn't include, such as SMS on Starter) never alerts.
- **Not alerted:** users, branches and active modules (`UNALERTED_METRICS`, and the same list in the database). The owner adds them one at a time, and the page that adds them already says when the plan is full. Otherwise every Starter business would be at its limit of one branch from the first day.
- **Banner:** above every workspace page, members who can see the subscription (`business_admin.subscription.view`) see the fullest limit reached, with a link to the plan. For example: "You've used 850 of your plan's 1,000 customers." It is computed live from the request's usage (`limitAlerts`), so it appears as soon as a limit is reached. It shows only while the business can add things (trialing, active, past due, grace).
- **Messages:** the hourly lifecycle job runs `check_usage_alerts()` (`usageAlerts` in its answer).
  - It records a `usage_alerts` row for each level reached.
  - It resolves the ones no longer reached: usage went down, the limit went up, or a new month began.
  - It tells the owners, in the app and by email (`usage.warning`, `usage.at_limit`). Only the highest level reached is told, at most once a week per metric and level, so usage going down and up again doesn't send a message each time.
  - A monthly limit's message says when it lifts: "until 1 February, unless you upgrade your plan".
- **Upgrade prompts:**
  - **Quota errors:** `402 QUOTA_EXCEEDED` from the guard carries `details.upgradeUrl` (`/settings/subscription`) when the member can see the plan, and says "Upgrade to add more." For the others it says "Ask the business owner to upgrade the plan."
  - **Links:** the calendar (booking, adding a customer) and the customer documents show "See plans" next to such an error (`UpgradeLink`). The "limit reached" notices on the customers, branches and users pages link to the plan (`UpgradeYourPlan`).
- **Kept:** `usage_alerts` holds the metric, level, period, the usage and limit when raised, whether the owners were told, and when it resolved. Members with `business_admin.subscription.view` can read their business's.

Tests: `access.test.ts` (`limitAlerts`, the quota error), `usage-alerts.test.ts`, `usage-banner-view.test.tsx`, `upgrade-link.test.tsx`, the lifecycle route's test and pgTAP `072_usage_alerts` (levels, messages, resolving, the weekly limit, a new month, access).

### Subscription history (Task 9.8)

Every change to a business's subscription, newest first (§8.B "subscription history"), at `/settings/subscription/history` for members with `business_admin.subscription.view`. The subscription page shows the latest 5 under **Recent changes**, with a link to the rest.

- **What:**
  - every `subscription_events` row: the status, plan and cancellation changes (written by the trigger), the plans assigned, trials extended, free days and add-ons from the Super Admin console, and the payments;
  - every refund of an upgrade credit;
  - every plan change authorised to start later (Task 9.4), with whether it started or was cancelled.
- **Shown with:** plans and modules by name, payments with their method, paid-until date and GST invoice, refunds with where they are and their credit note.
- **Moments:** what one transaction wrote is one row, for example a payment, the status and plan it changed, and the refund of the old plan's unused days. The changes come first, then what they changed, then refunds.
- **Who:**
  - "By you", or the member's name;
  - "By MakerZone" for changes from the Super Admin console (whoever made them), and for anyone who isn't a member;
  - "Automatic" for webhooks and scheduled jobs.
  - Super Admin reasons stay internal.
- **Times:** in the business's time zone.
- **Pages:** 30 moments a page. Older ones are at `?before=`, the `next_before` of the page before: a moment's exact time, so nothing is skipped or shown twice.

Data comes from `subscription_history(tenant, before, limit)`. It is a security definer function that checks the permission itself, because plans, modules and people's names aren't exposed through the API. The Super Admin console keeps its own view, with reasons and emails.

Tests: `history.test.ts`, `history-list.test.tsx` and pgTAP `073_subscription_history` (moments, who, documents, pages, access).

### Payment and webhook tests (Task 9.10)

Where each case in the plan's payment webhook tests (§30) is covered. Nothing calls Razorpay: events are signed with a test secret, and a stand-in plays the provider.

| Case                                                                                                              | Tests                                                                                                |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Signatures: valid, tampered, wrong secret, missing; old events refused as replays                                 | `razorpay.test.ts`, `webhooks.test.ts`, the route's test                                             |
| Duplicates: the same event again, the same payment under a new event id, two deliveries at once                   | `webhooks.test.ts`, pgTAP `067_subscription_checkout` / `069_subscription_plan_changes`              |
| Out of order: an older renewal never moves the period back; a failure older than the last payment changes nothing | pgTAP `067_subscription_checkout`, `068_subscription_lifecycle`                                      |
| Reconciliation: payments and events the webhooks missed, then the late webhook                                    | `reconciliation.test.ts`, pgTAP `071_subscription_reconciliation`                                    |
| All of the above end to end                                                                                       | `tests/integration/subscription-webhooks.test.ts`, plus `payment-webhooks` / `subscription-checkout` |

`subscription-webhooks.test.ts` posts real signed events to `POST /api/webhooks/razorpay` and lets the real handlers write to the local database. One business checks out Growth monthly, then:

1. Unsigned, forged, tampered and wrong-secret deliveries are refused with 401, and a correctly signed event older than 72 hours with 422. None of them is stored.
2. The first charge puts the business on Growth. Sent again, it is acknowledged as a duplicate, and under a new event id it is still recorded once.
3. Renewals arrive out of order: the later period is kept, and the older renewal, delivered twice at the same moment, is recorded once.
4. A failed charge older than the last payment is ignored. A newer one moves the subscription to past due, and the retry's payment makes it active again. A late "retries used up" event changes nothing.
5. A renewal whose webhook never came is recorded by the reconciliation, and the webhook arriving later changes nothing.

## Branding

`/settings/branding` (FR-BA-03) needs `business_admin.settings.view` to see and `business_admin.settings.update` to change. It covers the app name, main and accent colours, customer theme, email sender name, invoice footer, logo and favicon.

| Endpoint                                  | Does                                                         |
| ----------------------------------------- | ------------------------------------------------------------ |
| `GET /api/v1/branding`                    | every field, plus the logo / favicon with 1-hour signed URLs |
| `PATCH /api/v1/branding`                  | text and colour fields (`update_tenant_branding`)            |
| `PUT /api/v1/branding/{logo\|favicon}`    | `{ path }`: attach an uploaded image (`set_branding_file`)   |
| `DELETE /api/v1/branding/{logo\|favicon}` | remove it (`remove_branding_file`)                           |

**How an image gets there:**

1. The browser uploads the image straight to the private `tenant-files` bucket at `{tenant_id}/branding/{kind}/{uuid}.{ext}`. The storage policy only lets members write to their own business's branding folder (other uploads go through [signed upload URLs](#files)).
2. `set_branding_file()` checks the permission and the path. It also checks the type and size that Storage recorded, not what the client claims:
   - logo: PNG, JPEG or WebP, up to 1 MB
   - favicon: PNG or ICO, up to 256 KB
3. It records the file in `public.files`, points `tenant_branding` at it and soft-deletes the image it replaces. Every change is audited (`branding.file_changed`).

SVG is refused because it can carry script; branding never takes custom HTML, CSS or JS (§18.3). Storage objects for soft-deleted files are removed by the cleanup job (§24).

Where the branding shows (the site, the team sign-in, invitations and auth emails): [White label](#white-label-task-125).

## Customers

One `customers` table per business (FR-CORE-01), shared by appointments, billing, CRM and the store. Code: `src/modules/customers` (part of the `core` registry module). Pages: `/customers` (search and list), `/customers/new` and `/customers/{id}`.

| Endpoint                                                   | Does                                                                                                                                                                                                                                                      | Permission             |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `GET /api/v1/customers?q=&page=&pageSize=&tagId=&groupId=` | search name, phone, email or code; best matches first, newest first. With the CRM module, each has its `tags`, and `tagId` keeps those with that tag and `groupId` those in that [group](#customer-groups-and-follow-ups-task-115) (also `crm.note.view`) | `core.customer.view`   |
| `POST /api/v1/customers`                                   | create (201); plan's customer limit                                                                                                                                                                                                                       | `core.customer.create` |
| `GET` / `PATCH /api/v1/customers/{id}`                     | read; edit any field (null or blank clears)                                                                                                                                                                                                               | `view` / `update`      |
| `DELETE /api/v1/customers/{id}`                            | soft delete (204)                                                                                                                                                                                                                                         | `core.customer.delete` |

- **Business-wide:** customers belong to the business, not a branch. The customer permissions are checked without a branch (`app_private.require_permission`), so staff assigned to one branch can still add the person in front of them.
- **Phone numbers:** stored as E.164. Typed numbers are normalised by `normalisePhone`: a 10-digit number (or one with a leading `0` or `91`) is Indian (+91).
- **Duplicates:** a live customer's phone, email and code are unique within the business. A duplicate gets `409 CONFLICT` with `details.duplicate { id, name, field }`, and the form offers to open that customer.
- **Deleting:** soft (`deleted_at`). The customer disappears from lists and search, their phone and email become free, and history that points at them keeps working.
- **Usage:** the `customers` gauge is counted live, and `create_customer` enforces the plan's hard limit (MZ016); see [Usage and plan limits](#usage-and-plan-limits).
- **Writes:** only through `create_customer` / `update_customer` / `delete_customer`, which are audited (`customer.created` / `updated` / `deleted`).

## Customer notes, tags and history

The customer's page (`/customers/{id}`) with the CRM module (Growth and up): a line summing up their visits and invoices, their tags, notes about them and their history (FR-CRM-02 – FR-CRM-04, Task 8.1). Tags can be renamed or deleted at `/customers/tags`, and the customer list filters by one. Code: `src/modules/crm` (`notes.ts`, `tags.ts`, `history.ts`, `services/`) and migration `20261208110000_customer_crm` (`customer_notes`, `tags`, `customer_tags`).

| Endpoint                                                       | Does                                                                                                                                | Permission           |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `GET /api/v1/customers/{id}/notes`                             | `{ data }`: pinned first, then newest first (`id`, `body`, `isPinned`, `authorName`, `createdAt`, `updatedAt`)                      | `crm.note.view`      |
| `POST /api/v1/customers/{id}/notes`                            | `{ body, isPinned? }`: adds one (1–2000 characters); 201 with the note                                                              | `crm.note.create`    |
| `PATCH` / `DELETE /api/v1/customers/{id}/notes/{noteId}`       | `{ body?, isPinned? }`: changes the text, the pin or both; deletes it (204)                                                         | `update` / `delete`  |
| `GET /api/v1/customers/{id}/tags`                              | `{ data }`: their tags, by name (`id`, `name`)                                                                                      | `crm.note.view`      |
| `PUT /api/v1/customers/{id}/tags`                              | `{ tags: [name] }`: gives them exactly these (at most 20); names not in the list yet are added to it; `{ data }` with their tags    | `crm.note.create`    |
| `GET /api/v1/tags`                                             | `{ data }`: the business's tags, by name, each with `customerCount`                                                                 | `crm.note.view`      |
| `PATCH` / `DELETE /api/v1/tags/{id}`                           | `{ name }`: renames it for everyone with it (409 if the name is taken); takes it off every customer and out of the list (204)       | `update` / `delete`  |
| `GET /api/v1/customers/{id}/summary`                           | `{ appointments: { completed, noShows, cancelled, upcoming, lastVisitAt, nextAt }, invoices: { count, total, paid, due, lastAt } }` | `core.customer.view` |
| `GET /api/v1/customers/{id}/timeline?before=&beforeId=&limit=` | `{ data, next }`: their appointments, invoices and when they were added, latest first, `limit` (1–50, 20) at a time                 | `core.customer.view` |

- **Notes:** plain text, 1–2000 characters, with the author's name as it was then (their staff profile, else their own name). Pinned notes come first. Deleting is soft (`deleted_at`): a deleted note is gone from every list. Audited as `customer.note_added` / `note_changed` / `note_removed`, without the note's text (it can be health information).
- **Tags:** names of 1–40 characters, without commas, one per business whatever the case (`VIP` and `vip` are the same tag; spaces are tidied). There is no separate "create tag": tagging a customer with a new name adds it to the list (at most 200 per business), so the list stays what is in use. A tag taken off its last customer stays in the list until deleted. Audited as `customer.tags_changed` (added and removed), `tag.renamed` and `tag.deleted`. `search_customers` gained `p_tag_id` and returns each customer's tag names when the caller may see tags.
- **Who:** the CRM note permissions cover tags too. Viewing notes and tags is `crm.note.view` (Owner, Admin, Branch Manager, Staff, Accountant, Sales); adding notes and tagging is `crm.note.create` (also Staff); changing notes and renaming tags is `crm.note.update`, deleting either is `crm.note.delete` (Owner, Admin, Branch Manager). Writes go only through the functions (`create_customer_note`, `update_customer_note`, `delete_customer_note`, `set_customer_tags`, `rename_tag`, `delete_tag`); members can only read the tables.
- **History:** `customer_summary` and `customer_timeline` read appointments (at their start: status, whether still ahead, branch, services and who did them) and invoices (when issued: number, status, total, paid, branch and the appointment billed) only in the branches where the caller may see them (`appointments.appointment.view`, `core.invoice.view`); a part they can't see at all is null. The summary leaves cancelled invoices out; the timeline shows them as cancelled. The timeline pages by `(at, id)`: pass `next` back as `before` and `beforeId`. Notes have their own section and payments show on their invoice, so neither is in the timeline.
- **Without the module:** these endpoints answer `403 MODULE_NOT_ENTITLED` / `MODULE_DISABLED`, and the customer list has no `tags`.
- **Tests:** pgTAP `061_customer_crm` (each role, branch scope, audit, paging); `tests/integration/crm.test.ts` (the API, PostgREST and a plan without CRM).

### Customer groups and follow-ups (Task 11.5)

Two more parts of the CRM module (FR-CRM-05, FR-CRM-07). A **group** is a list of customers put together by hand ("Brides 2027"), at `/customers/groups`. A **follow-up** is something to do about a customer, by whom and when, at `/follow-ups` and on the customer's page. Code: `src/modules/crm`; migration `20270106090000`.

| Endpoint                                                      | Does                                                                                               | Permission          |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------- |
| `GET` / `POST /api/v1/customer-groups`                        | `{ data }` by name, each with `customerCount`; `{ name }` adds one (201; 409 if the name is taken) | `view` / `create`   |
| `PATCH` / `DELETE /api/v1/customer-groups/{id}`               | renames it; deletes it, keeping its customers (204)                                                | `update` / `delete` |
| `POST /api/v1/customer-groups/{id}/members`                   | `{ add?, remove? }`: customer ids, up to 500 in all; `{ customerCount }`                           | `crm.note.create`   |
| `GET /api/v1/follow-ups?state=&customerId=&assignedTo=&page=` | `open` ones soonest first, or `closed` ones last closed first, with `total` and `overdue`          | `crm.note.view`     |
| `POST /api/v1/follow-ups`                                     | `{ customerId, note, dueAt, assignedTo? }`; for the caller unless said (201 with `id`)             | `crm.note.create`   |
| `PATCH /api/v1/follow-ups/{id}`                               | any of `note`, `dueAt`, `assignedTo`, `status` (`open`, `done`, `cancelled`); 204                  | see below           |
| `GET /api/v1/follow-ups/assignees`                            | `{ data }`: who one can be for (`id`, `name`)                                                      | `crm.note.view`     |

- **Who:** the CRM note permissions again. The one a follow-up is for and the one who added it may change it with `crm.note.create`; anyone else needs `crm.note.update`. It can be for any active member with `crm.note.view`.
- **Groups:** at most 200, with names of 1–60 characters, one per business whatever the case. Who is in one: the customer list with `groupId`.
- **Reminder:** an in-app notification (`crm.follow_up_due`) queued for the due time, which each member can turn off. Changing the follow-up replaces it; finishing or cancelling it, deleting the customer, or suspending the member ends it (it comes back if they do). A time already past gets none.
- **Closed ones** are opened again before they are edited. Times are shown and typed in the business's time zone.
- **Deleting a customer** takes them out of their groups and cancels their open follow-ups.
- **Tests:** pgTAP `087_crm_groups_follow_ups`; `tests/integration/crm-follow-ups.test.ts`.

### Communication history (Task 11.6)

The "Contact history" card on a customer's page (FR-CRM-06). It shows everything the business sent the customer by email, SMS or WhatsApp, and every call or other contact the team logged, latest first. Code: `src/modules/crm` (`communications.ts`); migration `20270107090000`.

| Endpoint                                                             | Does                                                                                                                    | Permission        |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `GET /api/v1/customers/{id}/communications?before=&beforeId=&limit=` | `{ data, next }`: messages and logged contacts, latest first, 1–50 at a time (20); pass `next` back for the page before | `crm.note.view`   |
| `POST /api/v1/customers/{id}/communications`                         | `{ channel, direction?, outcome?, note?, contactedAt? }`: logs a contact (201 with `id`)                                | `crm.note.create` |
| `DELETE /api/v1/customers/{id}/communications/{contactId}`           | removes a logged contact (204)                                                                                          | see below         |

- **Messages:** each is linked to its customer when it is queued (`notifications.customer_id`). The link is made by matching the number (SMS, WhatsApp) or the email address, whatever its case, against the business's customers. Messages sent before this change were matched once by the migration.
  - Only messages to customers are linked: appointments, online bookings and deposits, and portal sign-in codes (`app_private.customer_event`). The business's own emails (plan, usage, invitations) are never linked, even when the owner is also a customer.
  - A message shows what it was, who it went to, when, and how it went (scheduled, sent, delivered, not delivered, couldn't be sent). It never shows its text or variables, so a sign-in code stays secret. Cancelled messages were never sent and don't appear.
  - There is no foreign key, so a message stays in the history whatever happens to the customer.
- **Logged contacts** (`customer_contacts`, read and written only through the functions):
  - `channel`: `call`, `sms`, `whatsapp`, `email`, `in_person` or `other`.
  - `direction`: `outbound` (the default) or `inbound`.
  - `outcome`, for calls only: `reached`, `no_answer`, `busy`, `left_message` or `wrong_number`.
  - `note`: up to 1000 characters.
  - `contactedAt`: within the last year and not ahead; now if not given. Times are typed in the business's time zone.
  - Each records who logged it. Logging and removing are audited (`customer.contact_logged`, `customer.contact_deleted`) without the note.
- **Who:** the CRM note permissions. Seeing the history needs `crm.note.view` and `core.customer.view`. Logging needs `crm.note.create`. The person who logged a contact may remove it; anyone else needs `crm.note.delete`. Removed contacts are kept, marked deleted.
- **Tests:** pgTAP `088_customer_communications`; `tests/integration/crm-communications.test.ts`; unit and component tests.

### Customer feedback (Task 11.7)

After a completed visit the customer can be asked for a rating of 1 to 5 stars and a comment (FR-CRM-09). The team sees the answers under Customers → Feedback and on each customer's page. Code: `src/modules/crm` (`feedback.ts`); migration `20270108090000`.

| Endpoint                                                   | Does                                                                                                                         | Permission        |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `GET /api/v1/feedback?customerId=&rating=&page=&pageSize=` | `{ items, total, summary, page, pageSize }`: answers, latest first, 1–100 a page (25); the summary ignores the rating filter | `crm.note.view`   |
| `GET /api/v1/feedback/settings`                            | `{ enabled, delayHours }`                                                                                                    | `crm.note.view`   |
| `PUT /api/v1/feedback/settings`                            | `{ enabled?, delayHours? }`: turns asking on or off, 0–72 hours after the visit; audited (`feedback.settings_changed`)       | `crm.note.update` |
| `GET /api/public/feedback/{token}` (business site)         | `{ data }`: the visit behind a link and any answer given                                                                     | none (the link)   |
| `POST /api/public/feedback/{token}` (business site)        | `{ rating, comment? }`: answers, or changes the answer (204)                                                                 | none (the link)   |

- **Off by default.** Once a business turns it on, marking an appointment completed asks its customer, `delayHours` later (2 by default). A customer is asked once per visit, and at most once a week. Customers who were deleted, or can't be reached, aren't asked.
- **The request** (`appointment.feedback_request`) goes by email, and by WhatsApp (else SMS) to a phone, each only when that channel is on, the customer accepts it and a template is registered. The platform has templates for all three.
  - It shows in the customer's contact history (Task 11.6) as "Feedback request".
  - It links to `/feedback/{token}` on the business's own site (`{{site_url}}`, made from its slug). The page is not indexed.
  - The token is random and only its hash is stored.
- **The link** stays open for 30 days. Until then the customer may change the answer. Queued requests are withdrawn once the customer answers or is deleted, or if the visit is moved off completed; in the last case the unanswered request is removed too.
- **Abuse:** opening and answering are rate-limited per IP (120 and 30 in 10 minutes). The public routes only work with the business site's tenant header, set by the proxy from the host.
- **Who:** seeing answers needs `crm.note.view` and `core.customer.view`. Changing the settings needs `crm.note.update` (Owner, Admin, Branch Manager, Sales). Needs the CRM module.
- **Tests:** pgTAP `089_customer_feedback`; `tests/integration/crm-feedback.test.ts`; unit and component tests.

### Birthdays and reminders (Task 11.10)

A business can wish its customers a happy birthday and anniversary, and remind those who haven't been back for a while (FR-CRM-08). It sets this up under **Customers → Birthdays and reminders** (`/customers/reminders`). The same page lists the birthdays and anniversaries of the next 7 days. Code: `src/modules/crm` (`reminders.ts`, `services/reminders.ts`); migration `20270111090000`.

| Endpoint                                        | Does                                                                                                                                                 | Permission        |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `GET /api/v1/customer-reminders/settings`       | `{ birthday, anniversary, revisit, revisitAfterDays, sendHour }`                                                                                     | `crm.note.view`   |
| `PUT /api/v1/customer-reminders/settings`       | any of those: each kind on or off, `revisitAfterDays` 7–365 (45), `sendHour` 6–21 (10); audited (`customer_reminders.settings_changed`)              | `crm.note.update` |
| `GET /api/v1/customer-reminders/upcoming?days=` | `{ data }`: birthdays and anniversaries in the next 1–31 days (7), today first, with `years` (how old they turn) and `marketingConsent`; at most 200 | `crm.note.view`   |
| `GET /api/internal/crm/reminders` (scheduler)   | the job, **hourly**: `{ businesses, birthdays, anniversaries, revisits }`                                                                            | `CRON_SECRET`     |

- **Off by default.** Each kind is turned on by itself.
- **Who gets them:** only customers who agreed to marketing messages (`marketing_consent`), and who aren't deleted. They go by email, and by WhatsApp (else SMS) to a phone. Each channel is used only when it is on, the customer accepts it and a template is registered, as for feedback requests.
- **Birthday and anniversary** (`customer.birthday`, `customer.anniversary`): on the day, in the business's time zone, once a year. Someone born on 29 February is greeted on 28 February in other years.
- **Re-visit** (`customer.revisit`): `revisitAfterDays` after the customer's last completed appointment, once per visit. None is sent if they have booked again since. It says which branch and when.
- **When:** the job runs hourly and does each business once a day, from its `sendHour`. Re-visits missed while the job didn't run are caught up, up to 7 days. Greetings are never sent late. Running the job again, or twice at once, sends nothing twice.
- **The texts:** a business can rewrite the three emails in **Settings → Notifications**. The platform has SMS and WhatsApp texts for all three, which go out once registered. The messages show in the customer's contact history (Task 11.6).
- **Who:** seeing needs `crm.note.view` (and `core.customer.view` for the dates). Changing needs `crm.note.update`. Needs the CRM module.
- **Tests:** pgTAP `092_customer_reminders`; `tests/integration/customer-reminders.test.ts`; unit and component tests.

## Dashboard figures

The dashboard's "How it's going" section (FR-RPT-01, Task 8.2) with the Reports & Analytics module (Growth and up) and `reporting.report.view` (Owner, Admin, Branch Manager, Accountant, Inventory Manager, Sales; not Staff). Without the module, those who see the subscription get a line saying where to find it (turn it on, or see plans). Code: `src/modules/reporting` (`dashboard.ts`, `services/dashboard.ts`), `src/app/(workspace)/dashboard/` and migration `20261208120000_dashboard_summary`.

| Endpoint                                            | Does                                                                                                                                                                                                                                             | Permission              |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| `GET /api/v1/reports/dashboard?from=&to=&branchId=` | the figures for the business's dates `from`..`to` (YYYY-MM-DD, at most 366 days) and the period of the same length just before: `sales`, `appointments` (null without the Appointments module) and `customers`; `branchId` narrows to one branch | `reporting.report.view` |

- **Periods:** Today, Last 7 days, Last 30 days and This month, each ending today on the business's clock (`todayIn`, `periodRange`) and compared with the same number of days just before (today with yesterday). A branch picker appears for anyone who sees more than one branch.
- **Sales:** invoiced (invoices not cancelled, by invoice date) and how many; collected (payments not reversed, by the day received); due now (still owed on invoices not cancelled, whenever issued); and each day's invoiced and collected, drawn as "Invoiced each day" for periods longer than a day.
- **Appointments:** by the day they start on their branch's clock: booked (all but the cancelled), completed, no-shows, cancelled and still ahead.
- **Customers:** added in the period and in all. Customers belong to the whole business, so the branch picker doesn't change them.
- **Branch scope:** `dashboard_summary` counts only branches where the caller has `reporting.report.view`. A branch outside them is `403`. Figures by day come from the [daily summaries](#daily-summaries); due now and still ahead depend on the moment, so they are read live (a partial index, `invoices_due_idx`, keeps "due now" from reading paid invoices).
- **Figures:** each tile shows its value (money in full under ₹1 lakh, then compact, e.g. ₹12.3L, with the exact amount for screen readers) and the change on the period before in words ("Up 12% on yesterday"). Only the arrow beside the words is coloured, green or red by whether that change is good (more no-shows is bad). The chart is one series in a blue validated against the card in both themes (`--viz-1`, with `--viz-grid`, `--viz-axis`, `--viz-good`, `--viz-critical` in `globals.css`). Each day's column has a tooltip on hover and focus, the arrow keys move between days, and "Show as a table" lists every day.
- **Tests:** pgTAP `062_dashboard_summary` (totals, the period before, local days, one branch, a branch manager's scope, refusals); `tests/integration/dashboard.test.ts` (a billed and part-paid visit through the API, validation, another business, a plan without the module); unit and component tests for the periods, the tiles and the chart.

## Reports

The Reports page (`/reports`, FR-RPT-02 – FR-RPT-06, Task 8.3): sales, appointments, staff, services and customers, for any dates and one branch or all, on screen or downloaded as Excel, CSV or PDF (FR-RPT-07). It needs the Reports & Analytics module and `reporting.report.view`, like the dashboard; downloads need `reporting.report.export` too (not Sales). The Appointments report shows only with the Appointments module on, and the Customers report only for those who may see customers (`core.customer.view`: it names them). Code: `src/modules/reporting` (`reports.ts`, `services/reports.ts`, `pdf/report-document.tsx`), `src/app/(workspace)/reports/` and migrations `20261209090000_reports` and `20270120090000_report_pdf_export`.

| Endpoint                                                                                  | Does                                                                                                                                                                                | Permission                |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `GET /api/v1/reports/{report}?from=&to=&branchId=&interval=`                              | `sales`, `appointments`, `staff`, `services` or `customers` for the business's dates `from`..`to` (at most 366 days); `interval` (`day` or `month`) splits sales and appointments   | `reporting.report.view`   |
| `GET /api/v1/reports/{report}/export?format=xlsx\|csv\|pdf&from=&to=&branchId=&interval=` | the same report as a file: Excel with every table, CSV with the main one, PDF with every table to print or send; audited as `report.exported` (report, format, dates, branch, rows) | `reporting.report.export` |

- **Filters:** one row above the report: Last 7 days, Last 30 days, This month, Last month and This year (each ending today on the business's clock), or any From and To; a branch picker for anyone who sees more than one branch; and for sales and appointments, each day or each month (each month by default past 62 days). Filters are in the address, so a report can be bookmarked or shared with a colleague who may see it.
- **Sales:** invoiced (invoices not cancelled, by invoice date), discounts and tax, collected (payments not reversed, by the day received) and still due on the period's invoices, each day or month, with a total; payments by method; each branch. The period's invoices cancelled since are counted apart.
- **Appointments:** by the day they start on their branch's clock: booked (all but the cancelled), completed, cancelled, no-shows and online (booked through the booking page), each day or month and each branch.
- **Staff:** for each person with something in the period: appointments they took part in, services they did (completed), no-shows, billed (invoice lines they did, tax in), booked time (appointments neither cancelled nor missed) and working hours (their hours at the branches less breaks, approved leave and holidays). Busy is booked time over working hours.
- **Services:** booked and done (in appointments), sold and billed (on invoices). Items typed in on an invoice are one row, "Other items".
- **Customers:** those with a visit (a completed appointment) or an invoice in the period, new (their first at these branches) or returning, and how many were added to the customer list (the whole business); the top customers by spend, then visits (20 on screen, everyone in the download), linked to their page.
- **Branch scope:** each report counts only branches where the caller has `reporting.report.view` (`app_private.report_branches`); a branch outside them is `403`. Sales, appointments and customers read the [daily summaries](#daily-summaries); staff and services read the period's appointment and invoice lines.
- **Downloads:** beside the dates, Excel holds every table of the report, one sheet each, with a bold header row that stays in view; CSV holds the main table. Money is plain numbers (Excel can add them up), days are YYYY-MM-DD and months YYYY-MM. Cells that could run as formulas are defused in CSV. The PDF (A4, landscape when a table has more than six columns) has the business's name, the report, its dates, the branch (or all branches) and when it was made on top, every table with amounts in the business's currency and totals in bold, and page numbers; at most 1,000 rows a table (the Excel file has them all). It carries no MakerZone branding, so white-label businesses can send it as their own. The file is built on request (no background jobs) and never cached.
- **Tests:** pgTAP `063_reports` (each report's figures, local days, working hours and a holiday, new and returning customers, a branch manager's scope, a reports-only role, another business, downloads and their audit); `tests/integration/reports.test.ts` (a billed and part-paid visit through every report and both downloads, validation, another business, a plan without the module); unit, service and component tests for the presets, the query, the sheets and each report's tables; `services/report-pdf.test.ts` renders real PDFs (heading, page size, pages, fonts, the row limit).

## Daily summaries

Pre-counted figures per branch and day (§25.7, Task 8.4), so the dashboard and reports don't read every invoice, payment and appointment of the period. Migration `20261209100000_daily_summaries`.

| Table                       | One row per                  | Holds                                                                                                        |
| --------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `daily_sales_summary`       | branch, invoice date         | invoices not cancelled: how many, invoiced, discounts, tax, still due; cancelled ones: how many and how much |
| `daily_payment_summary`     | branch, day received, method | payments not reversed: how many and how much                                                                 |
| `daily_appointment_summary` | branch, local start day      | booked (all but the cancelled), completed, cancelled, no-shows, online (not cancelled)                       |
| `daily_customer_summary`    | branch, day, customer        | visits (completed appointments), invoices (not cancelled) and spend; tells new customers from returning ones |

- **Always current:** triggers on `invoices`, `payments` and `appointments` (`daily_summaries`) add a row's new figures and take away its old ones in the same transaction as the change: an invoice paid or cancelled, a payment reversed, an appointment completed or moved to another day. A summary row that comes to nothing is removed. Updates that change nothing counted (notes, say) are skipped.
- **Recount:** `app_private.rebuild_daily_summaries(tenant, branch?)` counts a business's summaries again from the tables. The migration ran it for existing data, and a time zone change runs it (the business's or a branch's: appointments move to other local days). Writers share a per-business advisory lock that a recount takes alone, so a recount never misses or double-counts a change made meanwhile. Run it by hand to repair, e.g. after editing rows with triggers off.
- **Who reads them:** `dashboard_summary`, `report_sales`, `report_appointments` and `report_customers`, with the same results as before. Due now, still ahead and customers added are read live; staff and services reports read the period's lines.
- **Access:** service-only (RLS on, no policies, no grants to `authenticated`); members see them only through those functions, scoped to their branches.
- **Tests:** pgTAP `064_daily_summaries` (invoices, payments, paying, reversing, cancelling, booking, completing, moving, time zones, removing, a recount matching what the triggers kept, another business, the readers, no direct access); `062` and `063` check the dashboard and reports give the same figures.

## Staff

Staff profiles (FR-CORE-02) are the working, bookable people: stylists, doctors, therapists. A profile may link to a MakerZone login (`tenant_user_id`), but not everyone logs in. Each profile works at one or more branches (`staff_branches`). Code: `src/modules/core`. Pages: `/staff`, `/staff/new` and `/staff/{id}`. The services each person performs: see [Staff and services](#staff-and-services). Working hours, breaks and leave: see [Working hours, leave and holidays](#working-hours-leave-and-holidays).

| Endpoint                                       | Does                                                        |
| ---------------------------------------------- | ----------------------------------------------------------- |
| `GET /api/v1/staff?branchId=&includeInactive=` | by name; active only unless `includeInactive=true`          |
| `POST /api/v1/staff`                           | create with `branchIds` (1+)                                |
| `GET` / `PATCH /api/v1/staff/{id}`             | read; edit any field; `isActive` deactivates or reactivates |

**Who sees and changes whom (§15.2):**

| Role           | Sees                      | Changes                                                   |
| -------------- | ------------------------- | --------------------------------------------------------- |
| Owner, Admin   | everyone                  | anyone; deactivate / reactivate (`core.staff.delete`)     |
| Branch manager | everyone                  | staff whose branches, before and after, are all their own |
| Staff          | their own profile (`own`) | nothing                                                   |
| Accountant     | everyone                  | nothing                                                   |

Reads go through RLS (`app_private.visible_staff_ids`: view scope `all`, or the profile linked to your own login). Writes go only through `create_staff` / `update_staff`, which check the permission, the branch scope (`require_branch_scope`) and the linked login (an active member, one profile each). They are audited as `staff.created`, `staff.updated`, `staff.deactivated` and `staff.reactivated`.

Staff are deactivated, never deleted, so past appointments and invoices keep pointing at them.

## Services catalogue

One catalogue per business (FR-CORE-03), shared by appointments, billing and the booking portal. Code: `src/modules/core` (`catalog.ts`, `services/catalog.ts`). Pages: `/services` (grouped by category), `/services/new`, `/services/{id}` and `/services/categories`.

| Endpoint                                           | Does                                                          |
| -------------------------------------------------- | ------------------------------------------------------------- |
| `GET /api/v1/services?branchId=&q=`                | by name; with `branchId` only services offered there          |
| `POST /api/v1/services`                            | create                                                        |
| `GET` / `PATCH` / `DELETE /api/v1/services/{id}`   | read; edit; remove (soft, 204)                                |
| `GET` / `POST /api/v1/service-categories`          | categories in display order; create (added last)              |
| `PATCH` / `DELETE /api/v1/service-categories/{id}` | rename or reorder; delete (its services become uncategorised) |

- **A service:** name, category, duration, time kept free before and after, base price, SAC code, and whether it can be booked online. The tax rate and inclusive / exclusive GST come with tax configuration (6.4).
- **Branches:** stored as exceptions (`service_branches`). With no row, a branch offers the service at the base price. A row says "not offered here" or gives a different price. A new branch therefore offers the whole catalogue.
- **Who changes what:**
  - The catalogue itself (categories, services) needs `core.service.create` / `update` / `delete` and access to all branches.
  - `branches` alone (`PATCH` with only `branches`) needs `core.service.update` in each branch listed. That is how branch managers set availability and price at their own branch.
- **Removing:** soft (`deleted_at`). Appointments and invoices keep pointing at removed services. Changes are audited (`service.*`, `service_category.*`).

### Packages (Task 11.1)

Services sold together at one price (FR-SAL-02), such as "Bridal glow": a facial, a haircut and two manicures for ₹2,500. Everything in a package is billed at once; sessions paid for now and used later are [memberships](#memberships-task-112). Needs the Salon Management module. Code: `src/modules/salon`. Page: `/services/packages` (**Packages** on the Services page).

| Endpoint                                         | Does                                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `GET /api/v1/packages?includeInactive=`          | by name; on sale only unless `includeInactive=true`                                              |
| `POST /api/v1/packages`                          | `{ name, description?, price, priceIncludesTax?, isActive?, items: [{ serviceId, qty? }] }`; 201 |
| `GET` / `PATCH` / `DELETE /api/v1/packages/{id}` | read; change any field (`items` replaces the list); remove (soft, 204)                           |

- **A package:** a name (up to 60 characters, unique in any case; 409), a price, whether the price includes tax (`null`: the business default; it applies to every service in the package), and 2 to 20 services in all, counting one that is in it twice as two. At most 200 per business. Untick "On sale" to hide it from billing.
- **Who:** a package is part of the services catalogue: `core.service.view` to read, `core.service.create` / `update` / `delete` with all branches to change.
- **Where:** the price is the same at every branch. A branch sells the package when it offers every service in it. A package with a removed service can't be sold until it is edited.
- **On the bill:** a line `{ packageId, qty?, staffIds? }` becomes one invoice line per service ("Bridal glow: Facial"), so each keeps its own GST rate, SAC code and staff member, and reports count the services done. The price is shared in proportion to the services' prices at the branch, to the paisa, so the lines add up to it exactly. `invoice_items.package_id` says which package a line came from.
- **Discounts:** selling a package is not a discount, so it needs no approval. A package line takes no discount of its own; a bill discount applies as usual.
- **Not yet:** booking a package in the calendar or on the booking portal. Book its services, and bill the package at the counter.
- **Storage:** `packages` and `package_items`, written only by `create_package` / `update_package` / `delete_package` (audited as `package.*`). `expand_package_lines` does the sharing for `create_invoice`; `packageUnits` in `src/modules/core/billing.ts` does the same for the billing screen's preview. Keep the two in step (pgTAP 083 and `billing.test.ts` check the same cases).

### Memberships (Task 11.2)

Paid for now and used later, until an end date (FR-SAL-03). Two kinds: **sessions** of chosen services ("10 facials"), and a **balance** to spend ("pay ₹5,000, get ₹6,000"). Needs the Salon Management module. Code: `src/modules/salon`. Pages: `/services/memberships` (what is sold), New bill (selling and using), and the **Memberships** card on `/customers/{id}` (what is left, and every use).

| Endpoint                                            | Does                                                                                                                                              |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/memberships?includeInactive=`          | by name; on sale only unless `includeInactive=true`                                                                                               |
| `POST /api/v1/memberships`                          | `{ kind: "sessions", name, price, validityDays, services: [{ serviceId, sessions }], taxRateId?, … }` or `{ kind: "value", …, credit }`; 201      |
| `GET` / `PATCH` / `DELETE /api/v1/memberships/{id}` | read; change any field but `kind` (`services` replaces the list); stop selling (soft, 204)                                                        |
| `GET /api/v1/customers/{id}/memberships?usable=`    | what the customer holds, usable first, each with what is left and its last 50 uses; `usable=true`: only those usable today (`core.customer.view`) |

- **Selling:** an invoice line `{ membershipId, discount?, staffId? }`, one per line, on a bill with a customer. The customer gets a copy of what was sold (`customer_memberships`), so later changes to the membership don't affect it.
- **When it works:** while the invoice it was sold on is paid in full, through its last day (`validityDays` after the day of sale, whenever it is paid). The state (active, unpaid, used, expired, cancelled) is worked out from the invoice and the date, never stored. There is no extending one yet.
- **Using sessions:** an invoice line `{ serviceId, customerMembershipId, qty? }`, billed at 0. It is not a discount, so it needs no approval. At any branch that offers the service, for the same customer only. When billing an appointment, `useMemberships: true` uses a session for each service the customer has one of (the membership that ends first), and bills the rest.
- **Using a balance:** a payment `{ method: "membership", customerMembershipId, amount }`, alone or split with other methods. It can't buy another membership.
- **Undoing:** cancelling the bill gives its sessions back, and reversing the payment gives the money back; both are added to the ledger. Once a membership has been used, the invoice it was sold on can't be cancelled or its payment reversed (409, `MZ027`) until those uses are undone. There is no part refund of a used membership.
- **GST:** sessions are taxed when sold, at the membership's own rate, and are 0 when used. A balance is sold without tax, and the bills it pays are taxed as usual. **Confirm this treatment with an accountant before going live.**
- **Reports:** money spent from a balance came in when the membership was sold, so membership payments are left out of what was collected (Payments page, dashboard, sales report). They do count as paying the invoice. "Invoiced" counts both the sale of a balance and the bills it later pays. The services report has a "Memberships" row for sales, and counts sessions used as sold, at 0.
- **Limits:** a removed customer's or service's sessions can't be used. An appointment covered entirely by sessions leaves nothing for an online deposit to pay, so that deposit isn't applied.
- **Who:** the catalogue's permissions (`core.service.*`, all branches to change) for what is sold; `core.invoice.create` to sell or use sessions; `core.payment.create` to pay from a balance.
- **Storage:** `memberships`, `membership_services`, `customer_memberships`, `customer_membership_services` and the append-only ledger `membership_redemptions`. `create_invoice` and `record_payments` lock the sale's invoice and then the membership, so two bills at once can't spend the same session or rupee; triggers on `invoices` and `payments` give uses back (pgTAP 084).

### Staff commissions (Task 11.3)

What each person earns on what they do and sell (FR-SAL-04). Needs the Salon Management module. Code: `src/modules/salon` (`commissions.ts`, `services/commissions.ts`). Pages: `/commissions` (**Commissions** in the sidebar: each person's total for a period, the lines behind it, Excel and CSV) and `/commissions/rules`.

| Endpoint                                                     | Does                                                                                                                                                                     |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/v1/commission-rules`                               | every rule                                                                                                                                                               |
| `POST /api/v1/commission-rules`                              | `{ staffId?, appliesTo, categoryId?, serviceId?, rateType: "percent" \| "amount", rate }`; no `staffId`: everyone; 201. A second rule for the same person and thing: 409 |
| `PATCH` / `DELETE /api/v1/commission-rules/{id}`             | change `rateType` or `rate`; remove (204)                                                                                                                                |
| `GET /api/v1/commissions?from=&to=&branchId=&staffId=`       | each person's total, and the newest 200 lines behind it                                                                                                                  |
| `GET /api/v1/commissions/export?format=xlsx\|csv&from=&to=…` | the same as a file: Excel has every line (up to 10,000), CSV the totals; audited                                                                                         |

- **Rules:** a percentage, or an amount for each one, on `services` (all of them), a `category`, one `service`, `memberships` (selling one) or `other` (items typed in on a bill). One rule applies to a line: the person's own rules before everyone's, and within those the service's, then its category's, then all services'. So a person's own "all services" rule beats everyone's rule for one service. A rate of 0 means nothing is earned.
- **Who did it:** the staff member chosen on the bill's line. A line with no one on it earns nothing, and a package's services each count for who did them.
- **When:** a line earns when its bill becomes paid in full, by the rules of that moment, dated that day. When the bill stops being paid (a payment is reversed, or a zero bill is cancelled), the same amount is taken back, dated the day that happens. So a month already paid out never changes, and changing a rule never reaches back; bills paid before the first rule earn nothing.
- **Of what:** the line's price after discounts, before GST. A membership session is billed at 0, so it counts for its share of what the membership was sold for, shared by the services' current prices. A bill paid from a balance earns as any other.
- **Who:** `salon.commission.view` (Owner, Admin, Accountant; Branch Manager for their branches; Staff only what they earned themselves, without the rules), `.export` (the same without Staff), `.manage` with all branches for the rules (Owner, Admin). The migration gave these to the system roles of existing businesses.
- **Module off:** nothing is earned meanwhile; what was earned stays and can still be taken back.
- **Not yet:** paying commission out, adjusting an entry by hand, targets or slabs, sharing one line between two people, and commission on products.
- **Storage:** `commission_rules`, and the append-only ledger `commission_entries`, which keeps the rate it was earned at. Written by the trigger `commissions` on `invoices`, and by `apply_membership_lines` at the end of `create_invoice` for bills of 0, which are paid as soon as they are made (pgTAP 085).

### Clinic: patients and consultations (Task 11.4)

Patients, their visits and consultation types for clinics (FR-CLN-01 to 04). Needs the Clinic Management module. **Administrative data only:** no diagnosis, treatment notes or prescriptions; those wait for a separate Clinical Records module. Code: `src/modules/clinic`. Pages: `/patients` (**Patients** in the sidebar), `/patients/new`, `/patients/{id}`, `/services/consultation-types`.

| Endpoint                                                    | Does                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/patients?q=&page=`                             | by patient number, name or phone; newest first without `q`                                                                                                                                                                                                           |
| `POST /api/v1/patients`                                     | `{ customerId }` for a customer, or `{ customer: {…} }` for someone new, plus `patientNumber?`, `bloodGroup?`, `emergencyContactName?`, `emergencyContactPhone?`, `emergencyContactRelation?`; 201. Already registered, a number in use or a duplicate customer: 409 |
| `GET` / `PATCH` / `DELETE /api/v1/patients/{id}`            | read, change, or undo the registration (204; the customer stays)                                                                                                                                                                                                     |
| `GET /api/v1/patients/{id}/visits?before=&beforeId=&limit=` | appointments with their bills, and bills made without one, latest first                                                                                                                                                                                              |
| `GET /api/v1/consultation-types`                            | the services that are consultations, and their kind                                                                                                                                                                                                                  |
| `PUT /api/v1/consultation-types/{serviceId}`                | `{ kind: "new" \| "follow_up" \| "procedure" \| null }`; null: not a consultation                                                                                                                                                                                    |

- **A patient is a customer:** `{id}` is the customer's id. Name, phone, gender, date of birth and address are the customer's and are changed there. Someone new is added as a customer and registered together, or not at all.
- **Patient numbers:** `P-00001`, `P-00002`, … per business, or typed in (up to 20 letters, digits, `/`, `_`, `-`). A number given out is never given again, even after a registration is removed.
- **Consultation types:** a service of the catalogue marked as a new visit, follow-up or procedure. Duration, fee, tax, doctors and rooms are the service's, so booking and billing need nothing more.
- **Bills:** a patient's bills keep the number they had when billed, shown on the invoice and its PDF.
- **Visits:** worked out from appointments and bills, only in the branches where the caller may see each.
- **Who:** `clinic.patient.view` / `create` / `update` for Owner, Admin, Branch Manager and Staff; `delete` for Owner and Admin. Accountants, sales and inventory staff see no patients. Consultation types: `core.service.view`, and `core.service.update` with all branches to change.
- **Audit:** says which details changed, never what they were.
- **Not yet:** a free or cheaper follow-up within some days, a second person sharing a customer's phone number, importing or exporting patients.
- **Storage:** `clinic_patients`, `consultation_types`, `clinic_patient_counters` (internal), and `invoices.patient_number`, set by the trigger `patient_number` (pgTAP 086).

## Product catalogue (Task 13.1)

One catalogue of what the business sells (FR-CORE-04, FR-INV-01), shared by Inventory and, later, the online store. It lives in Core, like services. Code: `src/modules/core` (`products.ts`, `services/products.ts`). Pages: `/products` (grouped by category, searchable by name, brand, SKU or barcode), `/products/new`, `/products/{id}` and `/products/categories`.

| Endpoint                                                 | Does                                                                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/products?q=&categoryId=`                    | by name, with their variants; `q`: name, brand, SKU or barcode; a category includes its subcategories   |
| `POST /api/v1/products`                                  | create, with 1 to 100 variants; 402 at the plan's products limit                                        |
| `GET` / `PATCH` / `DELETE /api/v1/products/{id}`         | read; edit its own fields; remove it and its variants (soft, 204)                                       |
| `GET /api/v1/product-variants?productId=&q=&barcode=`    | variants with their product; `barcode` is exact, for scanners                                           |
| `POST /api/v1/product-variants`                          | `{ productId, attributes, sku?, barcode?, purchasePrice?, sellingPrice, mrp?, minStock?, reorderQty? }` |
| `GET` / `PATCH` / `DELETE /api/v1/product-variants/{id}` | read; edit; remove (a product keeps at least one)                                                       |
| `GET` / `POST /api/v1/product-categories`                | categories, each followed by its subcategories; create (`parentId` makes a subcategory)                 |
| `PATCH` / `DELETE /api/v1/product-categories/{id}`       | rename, reorder or move; delete (its subcategories too; their products become uncategorised)            |

- **A product:** name, brand, category or subcategory, description, unit (a GST unit quantity code such as `PCS`, `BTL` or `KGS`), HSN code, tax rate and whether its prices include tax. Its pictures are files (purpose `product_image`: PNG, JPEG or WebP up to 5 MB; the first is the main one).
- **Variants:** what is stocked and priced. Each has a SKU (left empty: the next free `SKU-00001` style code), a barcode, purchase and selling prices, the MRP (never sold above it), and a reorder level and quantity. A simple product has one variant with no options. A product sold in sizes or colours has several, each with up to 3 options (`{ "Size": "250 ml" }`) and the same option names; two variants never have the same options. SKUs and barcodes are unique in the business.
- **Categories:** one level of subcategories. Names are unique among siblings.
- **Who changes what:** the catalogue belongs to the whole business, so `core.product.create` / `update` / `delete` need access to all branches. Adding, changing or removing a variant is `core.product.update`. Reads go through RLS (`core.product.view`); writes only through the catalogue functions, which audit (`product.*`, `product_variant.*`, `product_category.*`).
- **Plan limit:** live products (not variants) count towards `products`: 200 on Starter, 2,000 on Growth and 10,000 on Professional to start with (Super Admin changes them under Plans).
- **Tax rates:** a rate a product uses can't be deactivated, as for services (409).
- **Not yet:** selling products on bills, import and export, and slugs and visibility for the online store. These come in the next Phase 13 and 14 tasks. Stock and warehouses: Task 13.2 below.

## Warehouses and stock (Task 13.2)

Where stock is kept and how it moves (FR-INV-02, FR-INV-03, FR-INV-08, FR-INV-10, FR-INV-13), in the Inventory module (Professional and Enterprise). Code: `src/modules/inventory` (`stock.ts`, `services/warehouses.ts`, `services/stock.ts`). Pages: `/stock` (what each warehouse holds and its value), `/stock/opening`, `/stock/ledger` and `/warehouses` (with the stock rules).

| Endpoint                                                                    | Does                                                                                                                        |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `GET` / `POST /api/v1/warehouses`                                           | by branch, each branch's default first; create `{ branchId, name, code?, isDefault? }`                                      |
| `GET` / `PATCH` / `DELETE /api/v1/warehouses/{id}`                          | read; rename, recode or make it the default; remove an empty one (409 while it holds stock; soft, 204)                      |
| `GET /api/v1/stock-balances?warehouseId=&q=&low=true`                       | on hand, reserved, average cost and value per item and warehouse; `q`: name, SKU or barcode; `low`: at or below the minimum |
| `GET /api/v1/inventory-transactions?warehouseId=&variantId=&before=&limit=` | the stock ledger, newest first, with the balance after each movement; `{ data, nextBefore }`                                |
| `POST /api/v1/opening-stock`                                                | `{ warehouseId, note?, lines: [{ variantId, quantity, unitCost? }] }`: 1 to 200 items; 201 `{ id, lines }`                  |
| `GET` / `PATCH /api/v1/inventory-settings`                                  | `{ allowNegativeStock }`                                                                                                    |

- **Warehouses** belong to a branch (branch-wise inventory, §24 D10); the branch is fixed once created. Codes are unique in the business (left empty: the next free `WH-1`). Each branch has one default warehouse: its first one, or the one made default. The default goes last, and only an empty warehouse can be removed; its history stays in the ledger.
- **Stock** lives only in `stock_balances` (variant × warehouse): on hand, reserved (for sales orders, later) and the weighted average cost. Every movement is a line in `inventory_transactions`, the append-only stock ledger (a trigger refuses changes). Each line has its type (`opening`, `grn`, `issue`, `sale`, `return`, `adjust`, `transfer_out`, `transfer_in`), quantity in or out, cost, the balance after it and the document that made it.
- **`app_private.stock_move()`** is the only way stock changes. It locks the balance row, so concurrent movements of the same item and warehouse run one after another and never oversell. It writes the ledger line and the balance in the same transaction. Goods in update the average cost; goods out are valued at it. It refuses to take stock below zero (MZ043, 409 "Not enough stock: 12 on hand.") unless the business allows negative stock (Warehouses → Stock rules, `business_admin.settings.update`). Goods receipts, sales, transfers and adjustments will all go through it.
- **Opening stock:** what a warehouse holds when the business starts using Inventory. Each item is counted once per warehouse: an item that already has movements there is refused. A blank cost uses the item's purchase price. Many items at once: import them from Excel or CSV (Task 13.3, see [Import and export](#import-and-export)).
- **Who:** `inventory.warehouse.*` (new; the Owner, Business Admin and Inventory Manager have all of it, a Branch Manager adds and changes their own branch's warehouses, everyone who sees stock sees warehouses) and `inventory.stock.view` / `create`, each for the warehouse's branch. Reads go through RLS in the caller's branches; writes only through the functions, which also need the Inventory module and audit (`warehouse.*`, `stock.opening_recorded`).
- **Not yet:** goods receipts and purchase orders, sales and goods issues, transfers, adjustments, batches, low-stock alerts, product import and stock export, and stock reports. These come in the next Phase 13 tasks. Removing a product that still has stock is allowed for now (its balance stays, hidden); the adjustments task adds the check.

## Suppliers (Task 13.4)

Who the business buys from (FR-INV-05), in the Inventory module. Purchase orders, goods receipts, supplier invoices and purchase returns (the next Phase 13 tasks) refer to them. Code: `src/modules/inventory` (`suppliers.ts`, `services/suppliers.ts`). Pages: `/suppliers` (search, active or inactive), `/suppliers/new` and `/suppliers/{id}`.

| Endpoint                                                                | Does                                                                                                                                         |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/suppliers?q=&status=active\|inactive\|all&page=&pageSize=` | `{ items, total, page, pageSize }` by name, 25 a page; `q`: name, code, contact person, email, GSTIN or 3+ phone digits                      |
| `POST /api/v1/suppliers`                                                | `{ name, code?, contactPerson?, phone?, email?, gstin?, stateCode?, address?, paymentTermsDays?, notes?, isActive? }`; 201 with the supplier |
| `GET` / `PATCH` / `DELETE /api/v1/suppliers/{id}`                       | read; change (null or blank clears an optional field); remove (soft, 204)                                                                    |

- **One of each:** a name (any case), a code and a GSTIN belong to one supplier in the business (409 on the field). Codes are short references (`SUP-1`, `SUP-2`, … when left empty, or their own, e.g. from Tally).
- **GST:** the GSTIN is checked and upper-cased; its first two digits are the supplier's GST state, which decides IGST or CGST + SGST on its bills. A supplier with a GSTIN always has that state.
- **Payment terms:** days to pay a bill (0 is on receipt; up to 365); blank when not agreed.
- **Inactive** suppliers keep their history but won't be offered for new purchases. Removing one frees its name, code and GSTIN; a supplier with open purchase orders can't be removed (409).
- **Who:** the role matrix groups suppliers with purchase orders, so it is `inventory.purchase_order.*`: the Owner, Business Admin and Inventory Manager manage them, a Branch Manager sees and adds them, the Accountant sees them. Reads go through RLS; writes only through `create_supplier` / `update_supplier` / `delete_supplier`, which also need the Inventory module and audit (`supplier.*`).
- **Not yet:** a supplier's bills and balance due (with supplier invoices), and importing suppliers from Excel (with the Phase 13 import/export task).

## Purchase orders (Task 13.5)

What the business orders from a supplier, into one warehouse (FR-INV-05), in the Inventory module. Goods receipts (below) receive stock against an approved order. Code: `src/modules/inventory` (`purchase-orders.ts`, `services/purchase-orders.ts`). Pages: `/purchase-orders` (open ones by default), `/purchase-orders/new` and `/purchase-orders/{id}` (a draft is edited in place).

| Endpoint                                                                                             | Does                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/purchase-orders?status=open\|all\|<status>&supplierId=&warehouseId=&q=&page=&pageSize=` | `{ items, total, page, pageSize }` newest first, 25 a page; `open`: draft, approved or partly received; `q`: part of the number         |
| `POST /api/v1/purchase-orders`                                                                       | `{ supplierId, warehouseId, orderDate?, expectedDate?, notes?, lines: [{ variantId, quantity, unitCost?, taxRateId? }] }`; 201, a draft |
| `GET` / `PATCH /api/v1/purchase-orders/{id}`                                                         | the order with its lines; change a draft (lines, when given, replace them all)                                                          |
| `POST /api/v1/purchase-orders/{id}/approve`                                                          | draft → approved                                                                                                                        |
| `POST /api/v1/purchase-orders/{id}/cancel`                                                           | `{ reason? }`: a draft or approved order with nothing received → cancelled                                                              |

- **Statuses:** draft → approved → partly received → received, or cancelled. Only a draft changes; anything else is 409. Approving needs an active supplier.
- **Numbers:** each branch numbers its orders like its invoices, `PO/26-27/0001` (the second branch `PO2/`), in **Settings → Numbering**, from the draft's order date. A draft keeps its number: its order date stays in that financial year and its warehouse in that branch.
- **Lines:** 1 to 200, an item once. A blank cost is the item's purchase price; no `taxRateId` is the product's GST rate, `null` none.
- **GST (an estimate; the supplier's bill decides):** CGST + SGST from a supplier in the branch's state, IGST from another state, none from a supplier without a GSTIN. The database works the totals out, each line rounded to paise; the form shows the same numbers while typing. Changing the supplier works them out again.
- **Suppliers:** a supplier with open orders can't be removed (409); a removed supplier's closed orders still read, without its name.
- **Who:** `inventory.purchase_order.*` at the order's branch: the Owner and Business Admin do everything; the Inventory Manager creates, changes and cancels (`delete`) but doesn't approve; the Accountant sees and approves; a Branch Manager sees and creates at their branches. Reads go through RLS (by branch); writes only through `create_purchase_order` / `update_purchase_order` / `approve_purchase_order` / `cancel_purchase_order`, which also need the Inventory module and audit (`purchase_order.*`).
- **Not yet:** sending the order to the supplier as a PDF or message, and approval rules by amount.

## Goods receipts (Task 13.6)

Goods that arrived at a warehouse from a supplier (GRN, FR-INV-04), in the Inventory module: against an approved purchase order or directly. Code: `src/modules/inventory` (`goods-receipts.ts`, `services/goods-receipts.ts`). Pages: `/goods-receipts` (Goods received), `/goods-receipts/new` (direct, or `?purchaseOrderId=` from an order's **Receive goods** button, with what is still to come filled in) and `/goods-receipts/{id}`.

| Endpoint                                                                                  | Does                                                                                                                                                       |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/goods-receipts?purchaseOrderId=&supplierId=&warehouseId=&q=&page=&pageSize=` | `{ items, total, page, pageSize }` newest first, 25 a page; `q`: part of the number or the supplier's challan/bill number                                  |
| `POST /api/v1/goods-receipts`                                                             | `{ purchaseOrderId }` or `{ supplierId, warehouseId }`, with `receivedDate?`, `supplierRef?`, `notes?`, `lines: [{ variantId, quantity, unitCost? }]`; 201 |
| `GET /api/v1/goods-receipts/{id}`                                                         | the receipt with its lines                                                                                                                                 |

- **Posted once:** saving moves the goods into stock straight away, one `grn` movement per line through `stock_move()` (the ledger's source is the receipt, its note the number), which also moves the weighted average cost. A receipt never changes; a purchase return or a stock adjustment (later tasks) corrects one.
- **Against an order:** the order must be approved or partly received (a draft: 409 "approve it first"); the goods come from its supplier into its warehouse. An item must be on the order, and a line can't take more than is still to come (422 on the line: "Only 6 left to receive."). A blank cost is the order line's. The order becomes partly received, then received; after that nothing more is received and it can't be cancelled.
- **Direct:** a supplier (active) and a warehouse; a blank cost is the item's purchase price.
- **Dates and numbers:** received today by default, never in the future nor before the order date. Each branch numbers its receipts `GRN/26-27/0001` (the second branch `GRN2/`), in **Settings → Numbering**.
- **Who:** receiving moves stock, so it is `inventory.stock.create` at the warehouse's branch (the Owner, Business Admin, Inventory Manager, and a Branch Manager at their branches); seeing receipts is `inventory.stock.view` in the branches they work in (the Accountant too). Reads go through RLS; writes only through `create_goods_receipt`, which also needs the Inventory module and audits (`goods_receipt.created`).
- **Not yet:** batches, expiry dates and serial numbers on receipt (with the batch/expiry/serial task), closing an order short when the rest won't come, and matching receipts to the supplier's bill (supplier invoices, next).

## Staff and services

Which staff perform which services (FR-APT-01, FR-APT-02), each optionally with their own duration and price. Needs the Appointments module. Code: `src/modules/appointments` (`staff-services.ts`, `services/staff-services.ts`). Pages: a **Services** card on `/staff/{id}` and a **Performed by** card on `/services/{id}` (one shared table: tick, and fill in a duration or price only where it differs).

| Endpoint                                  | Does                                                          |
| ----------------------------------------- | ------------------------------------------------------------- |
| `GET` / `PUT /api/v1/staff/{id}/services` | the services a staff member performs; `PUT` replaces the list |
| `GET` / `PUT /api/v1/services/{id}/staff` | the staff who perform a service; `PUT` replaces the list      |

- **Body:** `{ "services": [{ "serviceId", "durationOverride"?, "priceOverride"? }] }` (or `staff` / `staffId`). A blank or missing override means the service's own duration and the service's price at the branch. At most 1000 items, each listed once. `PUT` answers 204.
- **What a booking uses:** `serviceTerms(service, link, branchId)`: the staff member's duration and price where set, else the service's duration and branch price. Null when the branch doesn't offer the service, whatever the overrides.
- **Who changes it:** `core.staff.update`, in an active business.
  - From the staff side, the caller must manage every branch the staff member works at (`require_branch_scope`), as for editing their profile.
  - From the service side, only the rows that change are checked. A branch manager can add or remove their own staff and leaves everyone else as they were; the page shows other branches' staff locked.
- **Rules:** services must be live services of the business; staff must be of the business. Former staff can't be given services, but can be taken off them; deactivating someone keeps their list for when they come back. Removing a service takes it off everyone's list (trigger `staff_services_drop_removed`).
- **Storage:** `staff_services` (key: tenant, staff, service), read by every member through RLS. Written only by `set_staff_services` / `set_service_staff`, which lock the staff rows involved (so the two can't interleave), change only what differs and audit `staff.services_changed` / `service.staff_changed`.

## Working hours, leave and holidays

When each person works, and when the business is closed (FR-APT-03 to FR-APT-06). The slot engine (7.5) reads all of it. Needs the Appointments module. Code: `src/modules/appointments` (`schedule.ts`, `leave.ts`, `holidays.ts` and their `services/`). Pages:

- `/staff/{id}`: a **Working hours** card (the week, with "Use branch opening hours") and a **Time off** card (leave, and one-off blocked times).
- `/staff/leave`: requests awaiting approval and upcoming leave, linked from **Leave** on `/staff`.
- `/holidays`: under **Appointments** in the sidebar.

| Endpoint                                            | Does                                                             |
| --------------------------------------------------- | ---------------------------------------------------------------- |
| `GET` / `PUT /api/v1/staff/{id}/schedules`          | the weekly shifts and recurring breaks; `PUT` replaces both      |
| `GET /api/v1/staff/{id}/breaks?from=`               | one-off breaks by date                                           |
| `POST /api/v1/staff/{id}/breaks`                    | block a time: `{ date, start, end, reason? }`                    |
| `DELETE /api/v1/staff/{id}/breaks/{breakId}`        | remove a one-off break                                           |
| `GET` / `POST /api/v1/staff/{id}/leaves`            | a person's leave (`?status=&from=&to=`); request or record leave |
| `PATCH /api/v1/staff/{id}/leaves/{leaveId}`         | `{ status: "approved" \| "rejected" \| "cancelled", note? }`     |
| `GET /api/v1/staff-leaves?status=&from=&to=`        | leave across the business, e.g. `status=requested`               |
| `GET` / `POST /api/v1/holidays?from=&to=&branchId=` | holidays by date; add one                                        |
| `GET` / `PATCH` / `DELETE /api/v1/holidays/{id}`    | read; edit any field; remove                                     |

- **Times:** local wall-clock times in the business's time zone, never UTC. Weekdays are `"mon"` … `"sun"` (stored as 0 = Sunday), times `"09:30"`, dates `"2026-12-24"`.
- **Working hours:** `{ "hours": [{ "weekday", "branchId", "start", "end" }], "breaks": [{ "weekday", "start", "end" }] }`. A person can split a day between branches they work at. Shifts must not overlap (whatever the branch), nor breaks; at most 4 of each a day. Leaving a branch drops its shifts. Changing them needs `core.staff.update` and every branch the person works at, as for editing their profile. Former staff can't be given hours.
- **One-off breaks:** a blocked time on one date (a bank visit, training). They must not overlap another one-off break that day.
- **Leave:** whole days (`startDate`, `endDate`) or part of a day (`startTime` on the first day, `endTime` on the last). Stored as `[start, end)`, so whole days end at the next midnight. Types: casual, sick, earned, unpaid, other. At most a year at a time; open leave (requested or approved) never overlaps (409; exclusion constraint `staff_leaves_no_overlap`).
- **Who does what with leave (`core.staff_leave.*`):**

  | Role           | Sees      | Requests                    | Approves / rejects                       |
  | -------------- | --------- | --------------------------- | ---------------------------------------- |
  | Owner, Admin   | everyone  | anyone (approved at once)   | anyone's, their own too                  |
  | Branch manager | everyone  | their branches' staff, own  | their branches' staff; **not their own** |
  | Staff          | their own | their own (awaits approval) | nothing                                  |
  | Accountant     | everyone  | nothing                     | nothing                                  |

  Leave recorded by someone who could approve it is approved at once. Approvers can cancel requested or approved leave; anyone can withdraw their own request. A decided request stays decided ("This leave is already rejected."). Every step is audited (`staff_leave.requested` / `approved` / `rejected` / `cancelled`).

- **Holidays:** a date and a name, for every branch (`branchId` null) or one branch; closed all day, or `isFullDay: false` with the closed hours. One per date for the same branches (409). They need `appointments.booking_policy.view` to read and `.manage` to change (Owner and Admin; Branch managers read). A business-wide holiday needs all branches.
- **Storage:** `staff_availability` (key on staff + branch, so hours go when someone leaves a branch), `staff_breaks` (`recurring` with a weekday, or `one_off` with a date), `staff_leaves` (`timestamp` without time zone) and `holidays`. Hours, breaks and holidays are read by every member (the calendar needs them); leave by those with `core.staff_leave.view`. Written only by `set_staff_schedule`, `create_staff_break` / `delete_staff_break`, `request_staff_leave` / `set_staff_leave_status` and `create_holiday` / `update_holiday` / `delete_holiday`, which audit (`staff.schedule_changed`, `staff.break_added` / `break_removed`, `holiday.*`). Overlapping shifts are also refused by the exclusion constraint `staff_availability_no_overlap`.

## Rooms and equipment

Rooms, chairs and machines that only one booking can use at a time (§24.4 `resources`), for spas and clinics. Optional: a business without any books staff only. Needs the Appointments module. Code: `src/modules/appointments` (`resources.ts`, `services/resources.ts`). Page: `/resources` (**Rooms & equipment** under **Appointments** in the sidebar).

| Endpoint                                           | Does                                                          |
| -------------------------------------------------- | ------------------------------------------------------------- |
| `GET /api/v1/resources?branchId=&includeInactive=` | by branch and name; in use only unless `includeInactive=true` |
| `POST /api/v1/resources`                           | `{ branchId, name, type, isActive?, serviceIds? }`; 201       |
| `GET` / `PATCH` / `DELETE /api/v1/resources/{id}`  | read; change any field but the branch; remove (soft, 204)     |

- **A resource:** a name (one per branch, any case; 409), a type (`room`, `chair`, `machine` or `other`), its branch (set once) and whether it is in use. Untick "in use" while it's out of order. At most 200 per branch.
- **Which services need it:** `serviceIds`, the services that take it (`PATCH` replaces the list). At a branch, a booking for a service takes **one** of the service's resources there that are in use. With no resource linked at that branch, the service needs none there; with linked ones all out of use, it can't be booked there. `resourcesForBooking(resources, serviceId, branchId)` gives that answer for the slot engine (7.5).
- **Who changes them:** `appointments.booking_policy.manage` in the resource's branch (Owner and Admin; an Admin limited to some branches manages theirs). Every member reads them (the calendar needs them).
- **Removing:** soft (`deleted_at`), so appointments keep pointing at it, and its name is free again. Removing a service takes it off every resource (trigger `service_resources_drop_removed`).
- **Storage:** `resources` and `service_resources` (key: tenant, service, resource). Written only by `create_resource` / `update_resource` / `delete_resource`, which lock the services they link and audit `resource.created` / `updated` / `deleted`.

## Booking rules

How far ahead customers can book online, until when they can cancel or move a booking, and when they are sent a reminder (FR-APT-12, FR-APT-15, §24.4 `booking_policies`). Needs the Appointments module. Code: `src/modules/appointments` (`booking-policies.ts`, `services/booking-policies.ts`). Page: `/booking-policies` (**Booking rules** under **Appointments** in the sidebar).

| Endpoint                                              | Does                                                                       |
| ----------------------------------------------------- | -------------------------------------------------------------------------- |
| `GET /api/v1/booking-policies`                        | the business's rules, then each branch that has its own                    |
| `GET /api/v1/booking-policies/{business \| branchId}` | the rules in force there                                                   |
| `PUT /api/v1/booking-policies/{business \| branchId}` | change any rules (a new version); the rest stay as they are in force there |
| `DELETE /api/v1/booking-policies/{branchId}`          | the branch follows the business's rules again (204)                        |

| Rule                    | Means                                                                                                | Built-in |
| ----------------------- | ---------------------------------------------------------------------------------------------------- | -------- |
| `minAdvanceMin`         | online bookings start at least this many minutes from now                                            | 60       |
| `maxAdvanceDays`        | … and at most this many days ahead (1–365)                                                           | 60       |
| `cancelCutoffHours`     | customers can cancel until this many hours before the start                                          | 24       |
| `rescheduleCutoffHours` | customers can move a booking until this many hours before                                            | 24       |
| `maxReschedules`        | moves allowed per booking (0: never)                                                                 | 2        |
| `slotIntervalMin`       | start times offered every 5, 10, 15, 20, 30 or 60 minutes                                            | 15       |
| `reminderHours`         | customers get a reminder this many hours before (0: none, at most 168)                               | 24       |
| `onlineBooking`         | customers can book on the business's site ([booking portal](#booking-portal))                        | off      |
| `depositType`           | online bookings pay a deposit: `none`, `fixed` or `percent` ([deposits](#booking-deposits-task-106)) | none     |
| `depositValue`          | fixed: the amount (at most the price, 1 to 10,00,000); percent: 1 to 100 (whole); none: 0            | 0        |

- **Where they come from:** a branch's own rules, else the business's, else the built-in ones (`BOOKING_POLICY_DEFAULTS`, the same as `app_private.default_booking_policy`). `effectiveBookingPolicy(policies, branchId)` and `app_private.effective_booking_policy(tenant, branch)` answer that.
- **Versioned:** a change adds a version and marks the old one superseded; versions are never edited or deleted. Appointments (7.6) will point at the version they were booked under, so later changes don't move a customer's cut-off. Saving the same rules adds nothing. The reminder is the exception: a new `reminderHours` moves (or, for 0, cancels) the reminders of upcoming appointments where it is in force, as does a branch going back to the business's rules.
- **Who changes them:** `appointments.booking_policy.manage`: the business's rules need all branches; a branch's need that branch (Owner and Admin; an Admin limited to some branches sets theirs). Every member reads them.
- **Where they apply:** online bookings and customers' own changes (slot engine 7.5, status flows 7.8, booking portal 7.11). Staff booking at the desk aren't held to the lead time or window. Deposits: see [booking deposits](#booking-deposits-task-106); refund rules come with Task 10.7.
- **Storage:** `booking_policies` (one current version per business or branch: `booking_policies_current_key`). Written only by `set_booking_policy(tenant, {...}, branch?)` and `clear_booking_policy(tenant, branch)`, which audit `booking_policy.changed` / `cleared`.

## Free times (slot engine)

When a service can start at a branch on a day, for one staff member or anyone (FR-APT-07). The engine is in the database, so the booking RPC (7.6) checks a requested time with the same rules and never trusts the time a client sends. Needs the Appointments module. Code: `src/modules/appointments` (`slots.ts`, `services/slots.ts`) and migration `20261207110000_slot_engine`. Page: `/availability` (**Find a time** under **Appointments** in the sidebar).

| Endpoint                                                               | Does                                                                                                                                         |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/availability?branchId=&serviceId=&date=&staffId=&online=` | `{ data: [{ startAt, endAt, localStart, staffId, resourceId }], timeZone }` by start time; without `staffId`, one entry for each person free |

- **Free time:** the person's working hours at that branch that weekday, less recurring and one-off breaks, **approved** leave (requested leave blocks nothing) and holidays (business-wide or the branch's; full or part day), less what is already booked (at any branch, buffers included).
- **A start time fits** when the whole blocked time, from the buffer before to the buffer after (`buffer_before_min`, `buffer_after_min`), falls in that free time. Buffers can't run past the working hours. The length is the person's own (`duration_override`) or the service's. `endAt` is the end of the service, not of the buffer.
- **Who:** active, bookable staff who work at the branch and perform the service. Not where the service is turned off for the branch (`service_branches.is_offered`).
- **Rooms and equipment:** if the service needs one at that branch, a slot needs one free (not booked) too; it takes the first by name (`resourceId`). If all of them are out of use, there are no slots.
- **The grid:** start times every `slotIntervalMin` minutes of the booking rules, counted from local midnight (09:00, 09:15, …).
- **Time zones:** schedules, leave and holidays are wall-clock times. They are turned into instants with the branch's time zone (its own, else the business's, else Asia/Kolkata). `date` and `localStart` are wall-clock at the branch; `startAt` and `endAt` are instants. On the day clocks go forward, start times that don't exist (02:00–02:59 in New York) are skipped. On the day they go back, each start time is offered once, as the later (standard-time) one. A service always takes its real length.
- **Now:** staff see start times from now on. `online=true` shows what the booking portal (7.11) will show: online-bookable services only, from `minAdvanceMin` after now to `maxAdvanceDays` ahead.
- **Who reads them:** `appointments.appointment.view` in the branch (Owner, Admin, Branch Manager and Staff).
- **Storage:** none. `available_slots(tenant, branch, service, date, staff?, online?)` (jsonb) checks permission and calls `app_private.find_slots(…, now)`. The parts, shared with booking: `bookable_staff`, `staff_open_time` (`staff_free_time` in wall-clock time, through `ranges_in_zone` and `branch_time_zone`, less `staff_booked_time`), `service_needs_resource` and `free_resource` (`resource_booked_time`).

## Appointments

Booking a customer in for one or more services (FR-APT-08 – FR-APT-10, §24.4 `appointments`, `appointment_services`). Needs the Appointments module. Code: `src/modules/appointments` (`appointments.ts`, `services/appointments.ts`) and migrations `20261207120000_appointments`, `20261207130000_reschedule_appointment`, `20261207140000_appointment_status`, `20261207150000_appointment_invoice`, `20261207160000_appointment_reminders`, `20261208090000_appointment_usage` and `20261208100000_appointment_placement_lock`.

| Endpoint                                                                                            | Does                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/appointments?from=&to=&branchId=&staffId=&customerId=&status=`                         | those overlapping `[from, to)` (instants with their offset, at most 62 days), by start, with their services                                                             |
| `POST /api/v1/appointments`                                                                         | `{ branchId, customerId, startAt, services: [{ serviceId, staffId? }], notes?, idempotencyKey? }`; 201 (`warnings` near the plan's appointments per month; 402 over it) |
| `GET /api/v1/appointments/{id}`                                                                     | one, with its services (404 outside the branches the caller sees)                                                                                                       |
| `POST /api/v1/appointments/{id}/reschedule`                                                         | `{ startAt, version, lineId?, staffId? }`: moves it; the appointment, moved                                                                                             |
| `POST /api/v1/appointments/{id}/confirm`, `/check-in`, `/start`, `/complete`, `/cancel`, `/no-show` | `{ version, reason? }`: changes its status; the appointment, changed                                                                                                    |
| `GET /api/v1/appointments/{id}/history`                                                             | its status history, oldest first: the booking, then each change                                                                                                         |
| `POST /api/v1/appointments/{id}/invoice`                                                            | `{ version, discount?, discountApprovalCode?, notes? }`: bills it and completes it; 201 `{ invoice, appointment }` (200 when billed already)                            |
| `GET /api/v1/appointments/{id}/invoice`                                                             | `{ data }`: its invoice (the one not cancelled: `id`, `invoiceNumber`, `status`, `grandTotal`), or null                                                                 |
| `GET /api/v1/appointments/{id}/reminders`                                                           | `{ data }`: its reminders, latest first (`channel`, `hoursBefore`, `sendAt`, `status`: scheduled, sent, failed or cancelled, `sentAt`)                                  |

Each appointment comes with `customer: { name, phone }` (null when the caller can't see customers) and its `version`.

- **An appointment:** a customer, a branch and 1–10 services, one after another. The first starts at `startAt` (an instant with its offset, e.g. `2030-01-07T10:00:00+05:30`). Each next one starts when the one before is over, after the buffer after it and its own buffer before. Each service is a line with its staff member, the room or machine it takes, its times, its price (the staff member's, else the branch's, else the service's) and its blocked time (buffers included). The appointment spans the first start to the last end. It is created `booked`, from the desk (`source: staff`), and keeps the booking rules' version in force (`bookingPolicyId`; null: the built-in rules) for its cut-offs.
- **Never trusting the client's time (FR-APT-08):** `create_appointment` checks every line with the slot engine's rules: someone who performs the service at the branch (the one asked for, or the first free by name), their free time less what is booked, a free room when the service needs one. A time that isn't free answers `409 SLOT_UNAVAILABLE` ("Service 1: Asha is not free then."). Staff may book any start time (not only the grid), from now (5 minutes' grace) to two years ahead; the booking portal (7.11) will add the online rules.
- **Double booking (FR-APT-09):** exclusion constraints on `appointment_services` refuse overlapping blocked time for a staff member (at any branch) and for a room or machine, while the line is active, whoever writes the rows. Time may touch (one ends as the next starts, buffers included).
- **At the same moment (Task 7.13):** booking, moving and checking in a no-show choose a staff member and room in `app_private.place_appointment_line`, which first takes a transaction lock for the business, so those requests take turns there and each sees what the one before booked. Requests for anyone go to the next free person or room; a request that can't be placed gets the usual `409 SLOT_UNAVAILABLE` saying who or what isn't free. Each business has its own lock, held until the booking commits; looking up free times takes none. Two changes to one appointment from the same `version` (a move and a cancel, say): one is made, the other is `409 CONFLICT`. Billing twice at once makes one invoice. Tests: `tests/integration/appointment-concurrency.test.ts` sends several requests at once; pgTAP `060_appointment_conflicts` checks the lock and the constraints' edges.
- **Retries:** send `idempotencyKey`; the same key returns the appointment the first request made (201 again), even when the two arrive together (an advisory lock per key).
- **Statuses (FR-APT-11, `set_appointment_status`):** `booked → confirmed → checked_in → in_progress → completed`. Steps may be skipped. An appointment can also end as `cancelled` (from booked, confirmed or checked in) or `no_show` (from booked or confirmed, once its start has passed). A no-show who turns up after all can be checked in, if their time is still free. Completed and cancelled are final. Checking in, starting and completing wait for the appointment's day (on the branch's clock). Cancelled and no-show appointments free their time: the lines' `is_active` follows the status (trigger `appointment_services_follow_status`). A cancellation keeps its reason (`cancelledReason`). A change its status or time doesn't allow is `409 CONFLICT` with the reason ("This appointment is cancelled, so it can't be completed."); a stale `version` is also `409 CONFLICT`. A change to the status it already has does nothing. Each change raises `version` and is audited (`appointment.status_changed`).
- **History (`appointment_status_history`):** the booking (a trigger) and every status change, with who (named as they were then: their staff profile, else their own name), when, why and whether it was late. It is read with the appointment and never changed.
- **Billing (FR-APT-17, `invoice_appointment`):** one step, one transaction. It makes an invoice through `create_invoice` (GST, the gap-free number, and a bill `discount` with its approval as on the [billing screen](#billing-screen)). The invoice has the appointment's services at the prices booked, each with who did it, for its customer at its branch. It is linked to the appointment (`source_type: appointment`), and the appointment is completed if it wasn't yet (history and audit as for **Complete**). If the invoice can't be made (a discount that needs approval, say), the appointment stays as it was. Billing one that has an invoice already returns that invoice (200), even from an older `version`, so a second click doesn't bill twice. Once its invoice is cancelled, it can be billed again. A service deleted since, or no longer offered at the branch, is billed as an item with its name, tax rate and SAC code. Staff who have left aren't named on the line. Cancelled and no-show appointments aren't billed, nor any before its day (`409 CONFLICT`). It is audited (`appointment.invoiced`, with the invoice). Payment is recorded on the invoice.
- **Reminders (FR-APT-15, `appointment_reminders`):** the customer gets a reminder `reminderHours` (booking rules in force at the branch now; 24 by default) before the start, while the appointment is booked or confirmed: by email, and by WhatsApp or SMS when the business uses them and the customer accepts them ([channels](#channels-preferences-and-consent-task-102)). None on a channel the customer can't be reached on, when reminders are off (0), or when the reminder time has already passed at booking. Each is a notification (`appointment.reminder`) queued with its `send_at` and sent by the [dispatcher](#notifications), on the branch's clock: "Monday, 7 January 2030 at 10:00 AM", the services, the branch, and its phone number to change it. **Cancelled on change:** triggers call `app_private.sync_appointment_reminders` whenever something a reminder says changes: booking, moving, a status change (cancelled, no-show, checked in…), another customer, the customer's name, email address, phone number or deletion, the reminder time (booking rules), and (Task 10.2) the business's channels, the customer's answers and the templates being registered. It cancels the queued notification (`cancelled` in `notification_logs`, "the appointment changed") and queues the right one; a reminder that hasn't changed (confirming, say) is kept. One already being sent can't be stopped. A reminder's `status` follows its notification: `scheduled`, `sent`, `failed` (dead after retries, or bounced) or `cancelled`. Reminders are read with the appointment and written only by the database.
- **Who:** `appointments.appointment.create` in the branch books (Owner, Admin, Branch Manager, Staff); `appointments.appointment.update` moves appointments and changes their status (the same roles); billing needs that and `core.invoice.create` (so not the Accountant); `appointments.appointment.view` in the branch reads them, their history and their reminders (also the Accountant), and `core.invoice.view` an appointment's invoice. Booking is audited (`appointment.created`). Appointments are never deleted.
- **Booking rules for changes (FR-APT-12):** an appointment keeps the rules it was booked under (`bookingPolicyId`; null: the built-in ones, 24 hours and 2 moves). `app_private.late_change_rules` says which rules a change made now would break: `cancel_cutoff` (cancelling less than `cancel_cutoff_hours` before the start), `reschedule_cutoff` (moving less than `reschedule_cutoff_hours` before it) and `max_reschedules` (moved that many times already). These are the customers' rules: the booking portal (7.11) will refuse such changes. The desk may still make them for the customer, and they are recorded as late: `late` in the history for a cancellation, and `late: [rules]` in the `appointment.rescheduled` audit entry for a move. Reports can use this, and fees can later (CR).
- **Moving (`reschedule_appointment`):** the whole appointment moves to `startAt`. Its services stay in order, one after another, and each is checked again like a new booking. The appointment's own current time doesn't count, so it can move by a few minutes. `lineId` + `staffId` gives one service to someone else (someone who performs it there). Prices stay as booked. Only `booked` and `confirmed` appointments move, from now to two years ahead. Each move raises `version` and `rescheduleCount` and is audited (`appointment.rescheduled`, from and to). Landing where it already is changes nothing. Errors: a taken time is `409 SLOT_UNAVAILABLE`; a stale `version` (someone else moved it since it was read) is `409 CONFLICT`, so reload. Needs `appointments.appointment.update` in the branch.

## Calendar

The **Calendar** page (`/calendar`, FR-APT-11) shows a branch's appointments on the branch's clock, whatever the browser's time zone. It needs `appointments.appointment.view`. Code: `src/app/(workspace)/calendar` and the time arithmetic in `src/modules/appointments/calendar.ts`.

- **Day:** a column for each staff member who takes bookings at the branch. Their working hours are white; the rest of the day is shaded. Each service sits in the column of the person doing it.
- **Week:** a column for each day, one block per appointment. You can filter it to one staff member.
- **Move:** drag a block to another time, snapped to the branch's slot interval. In the day view you can also drag it to another person's column. The block moves at once and goes back, with a message, if the database refuses (taken time, or someone else moved it first). An appointment's details have a **Move** form that does the same from the keyboard.
- **Status:** an appointment's details offer its next steps: **Confirm**, **Check in**, **Start**, **Complete** and **No-show**. **Cancel appointment** asks why first. They also show its history: the booking and each change, with who, when and why, and late cancellations marked.
- **Reminders:** an appointment's details show its reminders, each with its channel: when it is scheduled for, sent, couldn't be sent, or was cancelled when something changed. Without one, they say why there might be none.
- **Bill:** an appointment's details offer **Bill** (asking first). It makes the invoice and completes the appointment. Once billed, the details show the invoice's number, total and status, with **Open invoice** to take the payment there.
- **Book:** click free time, or **New appointment**, to book there. You find or add the customer, pick the services (one after another) and who does each ("Anyone free"), and set the day, time and notes. Each booking dialog sends its own idempotency key. Booking needs `appointments.appointment.create` and access to customers.
- The appointments are fetched with TanStack Query (`["appointments", tenant, branch, from, to]`). The day, view and branch are kept in the address (`?date=&view=&branchId=`).
- **Online bookings** are marked **Online** on their block, and their details say "Booked online".

## Booking portal

Customers book one service on the business's own site, without an account (FR-APT-13, task 7.11). Code: `src/modules/appointments` (`portal.ts`, `services/portal.ts`), the adapters `src/services/captcha` (Cloudflare Turnstile) and `src/services/rate-limit`, and migration `20261210090000_booking_portal`. Pages: `/book` on the business's site (`src/app/sites/[slug]/book`), linked from its home page while it takes bookings online.

| Endpoint                                                            | Does                                                                                                                                                                                                |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/public/booking`                                           | `{ data: { name, currency, branches: [{ id, name, address, phone, timeZone, services: [{ id, name, description, category, durationMin, price, staff }] }] } }`; 404 when closed                     |
| `GET /api/public/booking/slots?branchId=&serviceId=&date=&staffId=` | `{ data: [{ startAt, localStart }] }`: each free start time once (anyone, or that staff member)                                                                                                     |
| `POST /api/public/booking`                                          | `{ branchId, serviceId, staffId?, startAt, name, phone, email?, notes?, idempotencyKey?, captchaToken? }`; 201 `{ data: { id, status, startAt, endAt, localStart, staffName, deposit, checkout } }` |
| `POST /api/public/booking/{id}/deposit`                             | after paying: the booking as it now is (Razorpay asked); see [deposits](#booking-deposits-task-106)                                                                                                 |

- **The page:** the customer picks a branch (when there are several), a service (by category, with its length and price), a staff member or "Anyone available", a day and one of the free times (fetched for that day; times are the branch's own). Then their name, phone number, and optionally an email address and a note, and **Request booking**. A time taken meanwhile: the message, the times fetched again, and the customer picks another. Then "Booking requested" with the day, time and who. The business's colour is used. Without online booking the page says so.
- **Where:** only on a business's own host (`<slug>.<platform>` or a verified custom domain). The business is the one the proxy resolved from the host (`x-mz-site-tenant-id`), never one named in the request. Anywhere else the endpoints answer 404.
- **Open when:** the business is active, its subscription allows changes (trialing, active, past due or in grace), it has the Appointments module (paid for and on), and **Customers can book online** is on in its [booking rules](#booking-rules) (`onlineBooking`, off by default; per branch like the other rules). It offers the branches where it is on, with their online-bookable services that someone bookable performs there.
- **The online rules:** the slot engine with `online`: online-bookable services, from `minAdvanceMin` after now to `maxAdvanceDays` ahead, on the grid. A booking must be one of those times and still free when it is placed (the same lock as the desk). Otherwise it is `409 SLOT_UNAVAILABLE` ("That time has just been taken"), without saying who is busy.
- **The booking:** `booked`, `source: online`, waiting for the business to confirm it. Everyone who can change appointments at that branch is told in the app (`booking.online`, linking to that day in the calendar). The customer is emailed that the request is in (`booking.received`) when they gave an address, and gets the usual reminder.
- **The customer:** the business's customer with that phone number, left as they are. A different name or email address typed goes into the appointment's notes, so the desk sees who booked. Otherwise a new customer (`source: booking`), with the email address unless another customer has it. Over the plan's customers or appointments per month: 402, "This business can't take online bookings right now".
- **Abuse:** a Turnstile CAPTCHA (when `TURNSTILE_SECRET_KEY` is set; the page shows the widget when `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is set, and the CSP allows Cloudflare's script and frame only then) and rate limits counted in the database: 300 reads per IP per 10 minutes; 10 bookings per IP per hour, 5 per phone number per day and 60 per business per hour (`429 RATE_LIMITED` with `Retry-After`). Customers sign in to see and cancel their bookings in the [customer portal](#customer-portal-task-108). `idempotencyKey` makes a retry return the first booking.
- **Storage:** `portal_business`, `portal_slots` and `portal_book` (security definer, executable by the service role only, so the checks above can't be skipped through the Data API), `take_rate_limits` and `app_private.rate_limit_hits` (hashed keys). Booking is audited as the system (`appointment.created`, `customer.created`, with the customer's IP).

### Booking deposits (Task 10.6)

A business can ask customers who book online to pay a deposit (FR-APT-16). The money goes into the business's **own Razorpay account**: MakerZone never holds it (plan §34 A8, question 5: the business's own keys first, Razorpay Route maybe later). Code: `src/modules/appointments` (`deposits.ts`, `services/deposits.ts`), `src/modules/core` (`payment-account.ts`, `services/payment-account.ts`), `razorpayCollections` in `src/services/payments`, and migration `20261230090000_booking_deposits`. Pages: **Settings → Online payments** (`/settings/payments`) and the deposit fields in **Booking rules**.

| Endpoint                                | Who                              | Does                                                                                                                                                          |
| --------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/payment-account`           | `business_admin.settings.view`   | `{ provider, keyId, mode: test \| live, connectedAt }` or `null`                                                                                              |
| `PUT /api/v1/payment-account`           | `business_admin.settings.manage` | `{ keyId, keySecret }`: tried with Razorpay first (422 when refused, 409 when Razorpay can't be reached; 10 tries per hour), then saved, replacing any before |
| `DELETE /api/v1/payment-account`        | `business_admin.settings.manage` | 204; 409 while booking rules ask for deposits or a deposit is being paid                                                                                      |
| `POST /api/public/booking/{id}/deposit` | anyone, on the business's host   | asks Razorpay about the booking's deposit: `{ data: booking }` with `checkout` while still to pay; 120 per IP and 30 per booking per 10 minutes               |
| `GET /api/internal/bookings/deposits`   | the scheduler (`CRON_SECRET`)    | the deposit job, **every 5 minutes**: `{ checked, paid, expired, refunded, failed }`                                                                          |

- **The account:** the owner (or an Admin) types the key id and key secret from Razorpay (**Account & Settings → API keys**). Test keys take test payments only. The secret is kept in **Supabase Vault** (`tenant_payment_accounts.key_secret_id`): members never read it, not even its id, and the API never sends it back. Only the server reads it (`payment_account_credentials`, service role) to call Razorpay. Connecting and disconnecting are audited (`payment_account.connected` / `disconnected`, without the secret). Disconnecting deletes the Vault secret.
- **The rule:** in the booking rules, for the business or a branch: a fixed amount (at most the service's price) or a whole percentage of the price. Under ₹1 (Razorpay's least) nothing is asked for. Turning a deposit on needs a connected account (409 "Deposits need a Razorpay account").
- **Booking:** the portal shows "A deposit of ₹150 is paid online when booking" and **Book and pay ₹150**. The booking is made as before (`booked`, its time taken) with a deposit to pay within **15 minutes** (`appointment_deposits`, `pending`). The answer carries what Razorpay Checkout opens with: the business's key id and an order in its account, made once (`set_deposit_order` keeps the first). Checkout opens straight away, filled in with what the customer typed. If the order can't be made, the hold is released and the customer is told online payment isn't available (409).
- **Paid?** The app never takes the browser's word. After Checkout, the page asks `POST /api/public/booking/{id}/deposit`, and the server lists the order's payments at Razorpay. An authorized payment is captured. `settle_deposit` records it: the amount and currency must be the deposit's. Then, and only then, the business is told (`booking.online`) and the customer emailed (`booking.received`), audited as `appointment.deposit_paid`. A second payment, or one of another amount, is refunded in full.
- **Not paid in time:** the job (or the next check) expires the deposit. A booking still only booked is **cancelled** ("The deposit wasn't paid in time.", by the system), so its time is free again. One the business confirmed meanwhile is kept, and a later payment counts. A payment that comes after the cancellation is **refunded in full** and the customer emailed (`booking.deposit_refunded`). Expired deposits are asked about hourly for a day.
- **No webhooks** from businesses' accounts: the job and the page's check are enough, and each step is idempotent (an existing refund is reused, never made twice).
- **The calendar:** an appointment shows its deposit: to pay (until when), paid, not paid or refunded.
- **The bill:** `invoice_appointment` takes a paid deposit off the appointment's bill: a payment `online` (provider `razorpay`, Razorpay's payment id as its reference, "Deposit paid online when booking"), up to the bill's total. If that payment is reversed and the appointment billed again, it comes off the new bill.
- **The CSP** allows Razorpay Checkout everywhere now (a document keeps its CSP through client-side navigation, so it can't be only the pages that pay).
- **Accepted for now:** an unpaid hold counts towards the month's appointments; a reminder could go out while a booking waits for its deposit (only for bookings within the reminder time).
- **Open decisions:** Razorpay Route (one platform account, payouts to businesses) instead of each business's own keys. Refunds when a paid booking is cancelled: Task 10.7, below.

Tests: `deposits.test.ts` (both), `portal.test.ts`, `booking-policies.test.ts`, `razorpay.test.ts`, pgTAP `080_booking_deposits` (privileges, Vault, the rules, booking, paying, expiry, late payments, refunds, the bill, who sees what) and the integration test `booking-deposits` (with Razorpay faked: connect, book, pay, cancel and refund, disconnect).

### Deposit refunds (Task 10.7)

The booking rules say how much of a paid deposit goes back when the visit doesn't happen (FR-APT-16 refund policies). Code: `refundFor`, `describeRefunds` and `refundEndedBooking` in `src/modules/appointments` (`deposits.ts`, `services/deposits.ts`), migration `20261231090000_deposit_refunds`.

| Rule (booking rules)      | Default | Means                                                                   |
| ------------------------- | ------- | ----------------------------------------------------------------------- |
| `cancelRefundPercent`     | 100     | cancelled at least `cancelCutoffHours` before the start: this much back |
| `lateCancelRefundPercent` | 0       | cancelled later (at most `cancelRefundPercent`)                         |
| `noShowRefundPercent`     | 0       | marked a no-show                                                        |

- **Customers see them before paying:** the booking portal lists them under the deposit ("Cancelled at least 1 day before: the deposit is refunded in full. Cancelled later: 50% of the deposit is refunded. Not turning up: the deposit isn't refunded."). A booking keeps the rules it was made under (`booking_policy_id`), so changing them later doesn't change what was promised.
- **Cancelling or a no-show** (`POST /api/v1/appointments/{id}/cancel` or `/no-show`) works the refund out in the same transaction (`set_appointment_status` → `end_appointment_deposit`): the deposit becomes `refunding` with its `refund_amount` and `refund_reason` (`cancelled`, `late_cancel`, `no_show` or `business`), and the status change's audit says `deposit_refund` / `deposit_kept`. Under ₹1 back, the business keeps it all and the deposit stays `paid`.
- **The refund** is made straight after, from the business's Razorpay account (`refundEndedBooking`: a partial refund of the deposit's payment, reusing one Razorpay already has), then `record_deposit_refund` marks it `refunded` and emails the customer (`booking.deposit_refund`: "…was cancelled, so we have refunded ₹100.00 of your deposit of ₹200.00"). If Razorpay fails then, the cancellation still stands and the deposit job (every 5 minutes, `deposit_refunds_due`) tries again.
- **Refund in full instead:** staff with `core.refund.create` (owner, admin, branch manager, accountant) can tick "Refund the deposit in full instead" when cancelling (`refundInFull: true`, reason `business`), for when the business calls it off.
- **Not paid yet:** cancelling a booking whose deposit is still to pay ends that deposit, so a payment that comes after is refunded in full (as a late one).
- **Came after all:** a no-show checked in later and billed has what was kept (the deposit less its refund) taken off the bill.
- **Disconnecting** the account waits until no refund is due (409).
- **Accepted for now:** a refund, once due, is made even if a no-show is checked in a minute later. Customers cancelling online ([customer portal](#customer-portal-task-108)) get the same refund rules.

Tests: `deposits.test.ts` (both), `booking-policies.test.ts`, `booking-portal.test.tsx`, pgTAP `081_deposit_refunds` (the rules, in time, late, in full, not paid yet, no-shows, the bill, disconnecting, who sees what) and the integration test `booking-deposits` (cancel → refunded through faked Razorpay).

### Customer portal (Task 10.8)

Customers sign in on the business's own site with the phone number they booked with, see their bookings and cancel one online (FR-APT-14). Code: `src/modules/appointments` (`customer-portal.ts`, `services/customer-portal.ts`, `services/customer-session.ts`), migration `20270101090000_customer_portal`. Page: `/my-bookings` on the business's site (`src/app/sites/[slug]/my-bookings`), linked from its home page and from `/book`.

| Endpoint                                   | Does                                                                                                                                                                                                                                         |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/public/customer/otp/send`       | `{ phone, captchaToken? }` → 202 `{ data: { sent: true } }`, the same for any number                                                                                                                                                         |
| `POST /api/public/customer/otp/verify`     | `{ phone, code }` → `{ data: { name } }` and the session cookie; 422 for a wrong, expired or used code                                                                                                                                       |
| `POST /api/public/customer/logout`         | 204; the session ends and the cookie is removed                                                                                                                                                                                              |
| `GET /api/public/me/bookings`              | `{ data: { customer: { name, phone, email }, bookings: [{ id, status, startAt, endAt, localStart, branchName, branchPhone, staffName, services, total, currency, deposit, cancel: { allowed, until, refund, reason } }] } }`; 401 signed out |
| `POST /api/public/me/bookings/{id}/cancel` | `{ reason? }` → `{ data: booking }`; 404 not theirs, 409 too late online or no longer booked                                                                                                                                                 |

- **Who:** customers, never team members: no account, no membership, no way into the workspace. Each business is its own sign-in, as its site is its own host: the session cookie (`mz_customer`, httpOnly, SameSite=Lax, Secure over HTTPS, no Domain) works on that host only, for 30 days. The database keeps only the token's hash (`customer_sessions`) and checks it belongs to that business.
- **The code:** 6 digits, for 10 minutes, 5 tries, once; a new one ends the one before (`customer_login_codes`, hashes only). It goes to a customer of the business with that number (`customers.phone_e164`): by **SMS** if the business uses SMS and its `customer.login_code` template is registered with MSG91, else **WhatsApp** (the same, and the customer agreed to WhatsApp), else the customer's **email**. SMS and WhatsApp are paid for from the business's [messaging allowance](#messaging-credits-and-quotas-task-105). Any other number, or a customer with no way to reach them, gets the same answer and nothing is sent, so the page never tells who is a customer ("If you've booked with us using this number, we've sent you a code…").
- **Abuse:** the Turnstile CAPTCHA on asking for a code, and rate limits: 10 codes per IP per hour, 100 per business per hour, 5 per number per hour (counted for any number, in the database; then `429`); 30 code tries per IP per 10 minutes; 120 bookings reads or cancellations per IP per 10 minutes.
- **My bookings:** a year back, the latest 50: upcoming first (soonest first), then past and cancelled. Each shows the services, day and time at the branch, who, the total and the deposit (paid, being refunded, refunded).
- **Cancelling online:** until the cut-off of the [booking rules](#booking-rules) the booking was made under (`cancelCutoffHours`), while it is booked or confirmed; later the page says to call the branch (customers can't cancel late online). Before cancelling, it says what of a paid deposit comes back ([refund rules](#deposit-refunds-task-107)); the refund is made straight after, as when the desk cancels. The history says "The customer (online)", the audit log `by: customer`, and everyone who can change appointments at the branch is told in the app (`booking.cancelled_online`, linking to that day in the calendar).
- **Closed when** the portal is (the business inactive, its subscription or the Appointments module off): no codes, and no one is signed in. A customer the business deletes is signed out.
- **Audit:** signing in is `customer.signed_in` (as the system, with the IP and browser).
- **Not yet (open decisions):** one sign-in across businesses (plan A4) needs a shared customer domain for the cookie; rescheduling online; customers choosing their messages (WhatsApp agreement) for themselves. The SMS and WhatsApp `customer.login_code` templates need registering (DLT through MSG91, Meta) before codes go that way; until then they go by email.

Tests: `customer-portal.test.ts` (both), `customer-session.test.ts`, the route tests, `my-bookings/customer-portal.test.tsx`, pgTAP `082_customer_portal` (privileges, codes, tries, limits, sessions, the list, cancelling, deposits, closing) and the integration test `customer-portal` (code → cookie → bookings → cancel → sign out).

## Tax and the GST engine

Tax configuration (FR-CORE-05, §8.H) lives at `/settings/tax`, under business settings permissions. Code: `src/modules/core` (`tax.ts`, `services/tax.ts`).

| Endpoint                             | Does                                                                  |
| ------------------------------------ | --------------------------------------------------------------------- |
| `GET` / `POST /api/v1/tax-rates`     | rates (every member: staff bill too); create                          |
| `PATCH /api/v1/tax-rates/{id}`       | rename or (de)activate; 409 while services still use it               |
| `GET` / `PATCH /api/v1/tax/settings` | prices include / exclude tax, rounding per line or invoice, round-off |
| `POST /api/v1/tax/calculate`         | the engine's answer for some lines; nothing is saved                  |

- **Rates:** a total GST % plus an optional cess. Kinds are taxable, nil rated, exempt and non-GST. A rate's percentage never changes: when GST changes, add the new rate, move services to it and deactivate the old one. "Add the standard GST rates" adds 5%, 18%, 40%, nil rated and exempt, which can then be edited freely.
- **CGST + SGST or IGST:** this follows the **place of supply**. It is intra-state when it matches the branch's state (the default) and inter-state otherwise. There is no tax-group table.
- **Branches without a GSTIN** can't charge GST, so they get a bill of supply with no tax.
- **Prices:** a business default (`tax_mode`), which a service (`price_includes_tax`) and a line can override. Inclusive prices have the tax taken out; exclusive prices have it added.
- **Rounding:**
  - `line`: each line's tax is rounded to the paisa.
  - `invoice`: each component is rounded once per rate and spread across the lines by largest remainder.
  - Either way, the lines add up to the totals and CGST equals SGST. `round_off_total` rounds the grand total to the rupee as a round-off line.

**The engine** is `app_private.compute_tax` (wrapped by `public.calculate_tax` for members). It works in Postgres `numeric` and is the single source of tax maths: invoices (6.6) store its result, and the billing screen asks it for live totals. TypeScript only displays the amounts.

It returns:

- per line: `taxable`, `cgst`, `sgst`, `igst`, `cess` and `total`, plus the rate snapshot;
- totals for each of those;
- `round_off` and `grand_total`;
- a `breakup` per rate.

Tested in `supabase/tests/database/040_tax.test.sql`.

## Document numbering

Each branch numbers invoices, credit notes and receipts with its own series (FR-CORE-06, §8.H). GST requires numbers to be at most **16 characters** (letters, digits, `/` and `-`), consecutive, and **unique per GSTIN per financial year**. Branches in the same state share a GSTIN, so each branch needs its own prefix. The settings live at `/settings/numbering`.

| Endpoint                                           | Does                                                                       |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| `GET /api/v1/document-series?docType=invoice`      | each active branch's series, the financial year, the next number (preview) |
| `PUT /api/v1/document-series/{branchId}/{docType}` | `{ prefix, includeFy, padding, resetYearly }`                              |

- **A series** (`document_series`) is a prefix, whether the financial year follows it, the minimum digits, and whether to restart every year or continue: `GLW/` + `26-27/` + `0001` = `GLW/26-27/0001`.
  - Prefixes never end in a digit and differ between branches, so two branches can't produce the same number.
  - A prefix another branch already numbered with this year is refused (MZ019).
- **Defaults:** the first time numbers are needed, every active branch gets a series. The default branch gets the business's invoice prefix (Settings → Business, `INV/` if none), and the others get `INV2/`, `INV3/` and so on. The year is included when it still fits with 4 digits.
- **Financial year:** `app_private.financial_year()` uses the business's `fy_start_month` and time zone (31 March 23:30 IST is still 2026-27).
- **Taking a number:** `app_private.take_document_number(tenant, branch, type, at)` is what invoices (6.6) will call, inside their own transaction. It creates the year's counter (`document_sequences`) when needed (from 1, or continuing last year's count) and takes the next value under a row lock. A rolled-back document gives its number back, so numbers never skip.
- **Changing a series** applies at once: this year's counter continues with the new prefix and digits.

## Invoices

Invoices and bills of supply (FR-CORE-06). Code: `src/modules/core` (`invoices.ts`, `services/invoices.ts`). Pages: `/invoices` (filters for status, branch, date and number) and `/invoices/{id}` (the invoice as printed, with a Cancel action). Bills are raised at the counter on the [billing screen](#billing-screen) (`/invoices/new`).

| Endpoint                            | Does                                                              | Permission (in the invoice's branch) |
| ----------------------------------- | ----------------------------------------------------------------- | ------------------------------------ |
| `GET /api/v1/invoices`              | `?branchId=&status=&customerId=&from=&to=&q=&page=`, newest first | `core.invoice.view`                  |
| `POST /api/v1/invoices`             | create (201)                                                      | `core.invoice.create`                |
| `GET /api/v1/invoices/{id}`         | lines, GST split, seller and buyer snapshots                      | `core.invoice.view`                  |
| `GET /api/v1/invoices/{id}/pdf`     | the invoice as a PDF (see [PDF invoices](#pdf-invoices))          | `core.invoice.view`                  |
| `POST /api/v1/invoices/{id}/cancel` | `{ reason }`; 409 once payments were received                     | `core.invoice.update`                |

`create_invoice()` does everything in one transaction:

1. Checks the permission **in that branch**.
2. Resolves each line. A catalogue service must be offered at the branch, and its description, branch price, tax rate, price basis and SAC fill in anything not sent. A custom line needs a description and a price.
3. Runs the GST engine.
4. Takes the next gap-free number.
5. Stores the invoice, its lines and **snapshots** of the seller (business, branch, GSTIN, address) and the buyer (customer, or `billTo`).

If anything fails, nothing is stored and no number is used.

- **B2B:** `buyerGstin` makes the buyer's state the place of supply (IGST when it differs from the branch's state).
- **Idempotency:** `idempotencyKey` makes retries safe. Repeating a create with the same key returns the first invoice.
- **Never changed, never deleted:**
  - Cancelling keeps the invoice and its number, with the reason. It is refused once payments were received (MZ020), so those need a refund (credit notes, CR) first.
  - Payments (6.7) update `amount_paid` and the status (`unpaid` → `partially_paid` → `paid`).
- **Visibility:** RLS shows invoices only in branches where the caller holds `core.invoice.view` (`app_private.branch_ids_with_permission`). Lines follow their invoice.
- **Links:** `source_type` / `source_id` link an invoice to the appointment it bills (7.9), and later an order. Each has at most one live (not cancelled) invoice: unique index `invoices_source_key`.

## Payments

Payments against invoices (FR-CORE-07). Code: `src/modules/core` (`payments.ts`, `services/payments.ts`).

- **On the invoice page:** "Record payment" takes one payment or a **split** (cash + UPI …) and shows what is still due. "Reverse" is for a payment recorded by mistake.
- **`/payments`:** the day's (or a range's) collections, with totals by method for closing the till.

| Endpoint                                      | Does                                                                  | Permission (in the branch)     |
| --------------------------------------------- | --------------------------------------------------------------------- | ------------------------------ |
| `GET` / `POST /api/v1/invoices/{id}/payments` | the invoice's payments; record `{ payments: [...], idempotencyKey? }` | `core.payment.view` / `create` |
| `GET /api/v1/payments`                        | `?invoiceId=&branchId=&method=&from=&to=&page=`, newest first         | `core.payment.view`            |
| `GET /api/v1/payments/summary`                | `?from=&to=&branchId=` (up to a year): totals by method               | `core.payment.view`            |
| `POST /api/v1/payments/{id}/reverse`          | `{ reason }`                                                          | `core.payment.update`          |

- **`record_payments()`** is one transaction that locks the invoice. It records each part, never more than the balance, and moves `amount_paid` and the status (`unpaid` → `partially_paid` → `paid`). It refuses cancelled invoices.
  - The parts of a split share a `batch_id`.
  - Repeating a request with the same `idempotencyKey` returns the first batch, so a double click records once.
- **Methods:** cash, UPI, card, bank transfer, cheque, online, other. Wallet and membership payments need balances (CR); gateway payments (`provider`, `provider_payment_id`) come with Razorpay.
- **Never deleted or edited:**
  - `reverse_payment()` marks a payment reversed with the reason and makes its amount due again.
  - Once all of an invoice's payments are reversed, it can be cancelled.
- **Day totals:** each payment stores the business's local date (`received_on`). `payment_summary()` sums completed payments in `numeric`, only in branches the caller may see.
- **Visibility:** RLS shows payments only in branches where the caller holds `core.payment.view`. Branch staff take payments at their own branch only. Reversing needs `core.payment.update` (owners, admins, accountants).

## Discounts

Discounts (FR-CORE-09) are taken off **before tax**, so GST is charged on the discounted value.

- **On a line:** `discount` (an amount) or `discountPercent`, not both.
- **On the whole bill:** `discount: { amount }` or `{ percent }` on `POST /api/v1/invoices` (and `/api/v1/tax/calculate` for previews). The engine shares it across the lines by largest remainder in paise: ₹100 off three ₹100 lines is 33.34 + 33.33 + 33.33. Each line's discount includes its share.
- **The invoice records** `discount_total`, its bill-level part (`invoice_discount`), the overall `discount_percent`, and who approved it.

**Approval** (Settings → Business → Discounts; `GET`/`PATCH /api/v1/discount-settings`): bills discounted by more than `discount_approval_percent` need approval. Empty means no limit, which is the default. When `create_invoice` sees a bill above the limit:

1. If the person billing holds `core.discount.approve` in that branch (owners, admins, branch managers), they approve it themselves.
2. Otherwise they need a **one-time approval code** (`discountApprovalCode`). A manager creates it under Invoices → "Approve a discount", or with `POST /api/v1/discount-approvals { branchId, maxPercent }`. A code:
   - covers one branch, up to a percentage;
   - is valid 15 minutes and works once;
   - is shown once and stored only as a SHA-256 hash (`discount_approval_codes`, service-only).
3. Otherwise the bill is refused with `403 FORBIDDEN` and `details.approval { reason, percent, limit }` (MZ021), so the billing screen can ask for a code.

## PDF invoices

`GET /api/v1/invoices/{id}/pdf` returns the invoice as an A4 PDF. It needs `core.invoice.view` in the invoice's branch and is a 404 otherwise. The invoice page links to it: "View PDF" opens it in the browser, and "Download" adds `?download=1` to save it. The file is named after the number (`INV/26-27/0001` → `INV-26-27-0001.pdf`) and sent with `Cache-Control: private, no-store`.

- **What's on it:** the title (tax invoice or bill of supply), number, date, place of supply and reverse charge; the seller and buyer from the invoice's snapshots; the items with HSN/SAC, discount, taxable value and GST; totals with round-off, paid and balance due; the amount in words (Indian numbering: lakh, crore); a GST summary per rate (CGST/SGST or IGST, cess); notes; "Authorised signatory"; and page numbers. A cancelled invoice carries a CANCELLED watermark and the reason.
- **Always as issued:** nothing is stored. Each request renders from the invoice's own snapshots, so a reprint matches the original even after the business or customer changes.
- **Branding:** the logo (PNG or JPEG; a WebP logo is left off, because PDFs can't embed it), the main colour as an accent rule, and the invoice footer text (terms, bank details). If branding can't be read or the logo can't be drawn, the PDF is still produced without it.
- **How:** `@react-pdf/renderer` on the server (Node runtime). The template is `src/modules/core/pdf/invoice-document.tsx`; fonts and rendering live in the adapter `src/services/pdf`. Text is set in **Noto Sans** (SIL OFL, `src/services/pdf/fonts`), because the PDF standard fonts have no ₹ sign. Only the glyphs used are embedded, so a PDF is ~20 KB. `next.config.ts` adds the font files to the route's server bundle (`outputFileTracingIncludes`). Indian scripts (Devanagari and others) need their own Noto fonts; they can be added as fallbacks in `PDF_FONT_FAMILIES`.

## Billing screen

`/invoices/new` ("New bill" in the sidebar and on `/invoices`) is the counter: needs `core.invoice.create` and an active business.

1. **Add items:** tap a service tile (search by name, Enter adds the first match; filter by category). A second tap adds one more. Prices are the branch's. "Custom item" takes a description, price and tax rate.
   With the Salon module, [packages](#packages-task-111) come first, and [memberships](#memberships-task-112) to sell last. What the customer already holds is shown under their name: **Use** adds a session, and a balance is one of the payment methods.
2. **Each line:** quantity (− / +), who did it ("Done by", staff at the branch), and a discount in ₹ or %. A package shows its services, each with who did it.
3. **Customer:** find one by name or phone, or add them on the spot (name and phone; a duplicate offers to bill the existing customer). Otherwise it's a walk-in, with an optional name and phone. A business buyer's GSTIN (and another state) sets the place of supply.
4. **Totals:** the GST engine's answer, live (`POST /api/v1/tax/calculate` through TanStack Query, 250 ms after the last change). The screen never computes tax itself; the saved invoice is computed again by `create_invoice`.
5. **Bill discount** in ₹ or %. Above the business's approval limit, a cashier who can't approve is asked for a manager's one-time code before charging (see [Discounts](#discounts)).
6. **Payment:** "Paid now" (cash by default; split across methods, each with an optional reference; cash given shows the change) or "Pay later". Then **Charge ₹…** / **Save bill**, and the next screen has View PDF, Download, Open invoice and New bill.

**How it's saved:** the `createBillAction` Server Action checks `core.invoice.create` (and `core.payment.create` when paying) in the branch before anything is saved, then `createBill()` (`src/modules/core/services/billing.ts`):

- creates the invoice (`create_invoice`), then records the payments (`record_payments`) against the **saved** total: a payment left blank takes whatever is left, so it always matches what the engine charged;
- both steps are idempotent (`pos-{uuid}` and `pos-{uuid}:pay`), so a double click or a retry bills and charges once;
- if the invoice is saved but the payment is refused, the bill comes back with `paymentError` and the cashier records the payment from the invoice instead of billing again.

The bill's state is a reducer in `src/modules/core/billing.ts` (client-safe, pure): lines, customer, discounts, and how they become the preview and `create_invoice` inputs, resolved the way the database resolves them (branch price, the service's tax rate and price basis, place of supply).

## Files

Files belong to a record and a purpose (FR-CORE-10). The first purpose is `customer_document`: a customer's ID proofs, consent forms or reports. It accepts PDF, PNG, JPEG or WebP up to 10 MB, upload and remove with `core.customer.update`, see with `core.customer.view`. The customer page has a **Documents** card. The second, `product_image` (Task 13.1), is a product's pictures: PNG, JPEG or WebP up to 5 MB, with `core.product.update` / `core.product.view`, on the product page. Code: `src/modules/core` (`files.ts`, `services/files.ts`), with the storage adapter in `src/services/storage`.

| Endpoint                               | Does                                                                                                                                |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/v1/files/upload-url`        | `{ purpose, entityId, mime, size }` → `{ path, uploadUrl, token, bucket, maxBytes }`                                                |
| `POST /api/v1/files`                   | `{ purpose, entityId, path, name }`: records the upload (201); 422 and the object is deleted when its content isn't an allowed type |
| `GET /api/v1/files?purpose=&entityId=` | a record's files, newest first                                                                                                      |
| `GET` / `DELETE /api/v1/files/{id}`    | details; remove (soft, 204)                                                                                                         |
| `GET /api/v1/files/{id}/signed-url`    | `{ url, expiresAt }`: a 5-minute link; `?download=1` saves it under its name                                                        |
| `GET /api/v1/files/{id}/content`       | redirects to a fresh signed URL (the app's View / Download links)                                                                   |

**An upload:**

1. **Prepare:** `prepare_file_upload()` checks the permission, that the record belongs to the business, the type and the size, and picks the path `{tenant}/{module}/{folder}/{record}/{uuid}.{ext}`. The server signs an upload URL for that path only (service role).
2. **Send:** the browser sends the bytes straight to Storage (`uploadToSignedUrl`); they never pass through our server. Other clients `PUT` to `uploadUrl` with the file's `Content-Type` (and the `apikey` header).
3. **Record:** the server checks the path belongs to this business and record, reads the first bytes and tells the real type from them (**MIME sniffing**: `%PDF-`, PNG, JPEG, `RIFF…WEBP`). A file whose content isn't an allowed type is deleted. `register_file()` then records it from the type and size Storage saw, never what the client claims, and audits `file.uploaded`.

**Access:**

- Members can't read or write tenant files with their own session, except the branding folder (logos). Everything else is uploaded through signed upload URLs and read through **5-minute signed URLs** the server makes after RLS has shown it may see the record.
- `files` rows are readable per record type (`app_private.readable_file_scopes()`, set-based): branding images by every member, customer documents with `core.customer.view`. Rows are written only by `register_file()`, `set_branding_file()` and `remove_file()`.
- Removing is a soft delete, audited as `file.deleted`. The storage object is removed by the cleanup job (§24). The plan's storage limit (`storage_bytes`) is counted and enforced with the usage counters (6.13). Image re-encoding (stripping metadata) is still to come.

To add a purpose: a row in `app_private.file_purpose_rules()`, its record type in `file_entity_exists()` and `readable_file_scopes()`, and the same rule in `FILE_PURPOSE_RULES` (`src/modules/core/files.ts`).

## Import and export

`/import-export` ("Import & export" under Business; also linked from Customers and Services) brings customers and services in from Excel (.xlsx) or CSV, and exports them (§8.E v1). With the Inventory module it also imports opening stock (Task 13.3, FR-INV-12). Code: `src/modules/core` (`imports.ts`, `services/imports.ts`, `services/exports.ts`), with the spreadsheet adapter in `src/services/spreadsheets` (exceljs, papaparse).

| Endpoint                                                             | Does                                                                                              | Permission                                           |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `GET /api/v1/imports/templates/{customers\|services\|opening_stock}` | `?format=xlsx\|csv`: the file to fill in (Excel adds notes on each column)                        | `core.import_export.view`                            |
| `POST /api/v1/imports`                                               | multipart `entity`, `file`: checks the file and stores the preview (201); nothing is imported yet | `core.import_export.create` + creating those records |
| `GET /api/v1/imports`, `GET /api/v1/imports/{id}`                    | history; one import's preview, problems and result                                                | `core.import_export.view`                            |
| `POST /api/v1/imports/{id}/commit` / `/cancel`                       | runs the ready rows (repeat-safe); drops a checked file                                           | `core.import_export.create`                          |
| `GET /api/v1/imports/{id}/errors`                                    | every problem as CSV: row, column, problem                                                        | `core.import_export.view`                            |
| `GET /api/v1/exports/{customers\|services}`                          | `?format=xlsx\|csv`: every record, in the template's columns; audited (`data.exported`)           | `core.import_export.export` + viewing those records  |

**An import:**

1. **Check:** the file is read by its content (an .xlsx is a zip, checked against zip bombs; a CSV is UTF-8, or Windows-1252 from older Excel). The header is matched to the template's columns by name, in any case, with common aliases ("Mobile" for Phone). Every row is checked with the **same schemas as the forms**. Duplicates are found within the file and among existing records: customers by phone, email and code, services by name. `create_import_job()` stores the ready rows and every problem; this is the preview.
2. **Run:** `commit_import_job()` imports the ready rows in **one transaction with the result**. Each row goes through `create_customer()` / `create_service()`, so permissions, duplicates, the plan's customer limit and the audit trail all apply as for one record. A row the database refuses is undone alone and reported. The job ends `completed`, `partially_completed` or `failed`, and running it again returns the same result.
3. **Fix:** download the problems (CSV), correct the file and import it again.

- **Services:** categories are matched by name and created once if new. The tax rate is found by name or % among the active rates. Blank "Online booking" means yes; blank "Price includes tax" uses the business setting.
- **Customers:** imported customers are marked "Imported". Dates may be YYYY-MM-DD or DD/MM/YYYY. "Agreed to offers" takes yes or no.
- **Opening stock** (`entity=opening_stock`; the Inventory module, `inventory.stock.create`): one row per item and warehouse, with the warehouse (its code, or its name when that is unique), the item (its SKU in any case, or its barcode; both must agree), the quantity (above 0, up to 3 decimals) and the cost each (blank: the item's purchase price). Only the warehouses and items they can see are matched. An item that already has movements at that warehouse is refused, and so is the same item and warehouse twice in a file. Running it counts each ready row on its own through `app_private.record_opening_line()` (the rules of `record_opening_stock()`, with the row's warehouse branch checked), as `opening` ledger lines of source `import_job` with the import's id and the note "Imported from <file>". Opening stock isn't exported; stock reports will be.
- **Limits:** up to 1,000 rows and 4 MB per file (under the hosting limit for a request body). Larger files, saved field mapping and background processing come later (§8.E).
- **Exports:** in the template's columns, so a file can be edited and imported again. CSV cells starting with `=`, `+`, `-`, `@`, tab or CR get a leading `'` (CSV injection); the importer drops it again. Excel cells are always text or numbers, never formulas.

## Active business and branch

A user can belong to several businesses and work in several branches (§3.3, §13.2).

| Endpoint                        | Does                                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------------------- |
| `GET /api/v1/me`                | user, profile, `workspaces` (active memberships with their branches and roles), `active` |
| `PUT /api/v1/me/active-context` | `{ tenantId, branchId? }`: check and switch; the web remembers it in cookies             |

**How the active context is chosen:**

1. `X-Tenant-Id` (and optionally `X-Branch-Id`) headers. Mobile and API clients use these. It's an explicit choice, so a business the user doesn't belong to returns `403 NOT_A_MEMBER`. A suspended business, or a branch outside the user's scope, returns `403 FORBIDDEN`.
2. Otherwise the httpOnly `mz_tenant` / `mz_branch` cookies, which the header switcher (`src/app/_components/workspace-switcher.tsx`) sets. These are only a remembered choice: if it no longer applies (the user left, the business was suspended, the branch was unassigned), the app falls back instead of failing.
3. Otherwise the first active workspace, with businesses the user owns first. The branch defaults to the default branch, or the first branch the user is assigned to.

The list comes from `my_workspaces()`: active memberships only, closed businesses hidden, and inactive branches left out. A choice from the browser is never trusted on its own; RLS and the database functions check membership again on every call.

## Branches

| Endpoint                      | Does                                                                                            |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| `GET /api/v1/branches`        | list the active business's branches (`?includeInactive=true` for deactivated ones too)          |
| `POST /api/v1/branches`       | create `{ name, code, address?, gstin?, stateCode?, timezone?, phone?, email?, workingHours? }` |
| `GET /api/v1/branches/{id}`   | one branch                                                                                      |
| `PATCH /api/v1/branches/{id}` | change any field (`null` clears it), `isActive`, or `isDefault: true`                           |

**Rules** (`supabase/migrations/*_branch_management.sql`, enforced in the database):

- Branches are written only through `create_branch` / `update_branch`. There are no direct table writes.
- **Permissions:**
  - creating needs `branch.create`
  - editing fields needs `branch.update`; a branch manager can edit only their own branches
  - activating or deactivating needs `branch.delete`
  - creating, (de)activating and changing the default need access to all branches
- **Plan limit:** the plan's `branches` hard limit counts active branches. Going over it, by creating a branch or reactivating one, returns `402 QUOTA_EXCEEDED` with the limit. Starter allows 1, Growth 2, Professional 5.
- **Default branch:** there is always exactly one, and it must stay active. To change it, make another branch the default.
- **Audit:** every change writes an audit row with the before and after values.

**Working hours:** `{ "mon": [{ "open": "09:00", "close": "18:00" }], …, "sun": [] }`. Use 24-hour times; shifts must not overlap; at most 4 shifts a day. A missing or empty day means closed.

## Hostnames (business sites)

The proxy (`src/proxy.ts`) resolves every request's Host header (§18.1):

| Host                                                                         | Serves                                                      |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `app.<platform>`, the host of `NEXT_PUBLIC_APP_URL`, Vercel deployment hosts | the workspace (this app)                                    |
| `admin.<platform>`                                                           | Super Admin (Phase 4)                                       |
| `<platform>`, `www.`, `help.`                                                | marketing; `help.`: [help centre](#help-centre-task-123)    |
| `<slug>.<platform>`                                                          | that business's public site, if the business is active      |
| a [custom domain](#custom-domains-task-124)                                  | its business's site, if the domain is working (`active`)    |
| anything else (`api.`, `a.b.`, unknown domains, failed lookups)              | `404 Site not found`: a host never falls back to a business |

- **Platform domain:** `NEXT_PUBLIC_PLATFORM_DOMAIN` (default `localhost`). Locally, open `http://<slug>.localhost:3000`; browsers send `*.localhost` to your machine.
- **Business sites:** served from `src/app/sites/[slug]` through a rewrite. That route can't be reached directly. Its home page is a placeholder that links to the [booking portal](#booking-portal) (`/book`) while the business takes bookings online; the store comes later.
- **Lookups:** `public_site_by_slug` / `public_site_by_hostname` return public fields only. They are cached per server instance: found sites for 60 s, misses for 10 s, errors never. Call `invalidateHostCache()` after changing a slug, domain or status.
- **Headers:** the proxy sets `x-mz-host-kind` and `x-mz-site-tenant-id` on the request after removing any copies the client sent.
- **Main address:** a business that made a custom domain its main address has page visits on its other hosts sent there first (`src/lib/http/primary-host.ts`).

## Custom domains (Task 12.4)

A business can use its own domain (such as `book.glowsalon.in`) for its site, besides the free `<slug>.<platform>`, which keeps working. Owners and admins add one under **Settings → Domains**; support sees every business's under **Domains** in the admin portal. Code: `src/modules/tenants/domains.ts`, `services/domains.ts`, `services/domain-checks.ts`, the hosting adapter in `src/services/domains`; migration `20270115090000`.

| Endpoint                                     | Does                                                                                                         | Who                              |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| `GET /api/v1/domains`                        | `{ domains, limit }`: each with its status, the TXT record to add, the DNS records to set and the last error | `business_admin.settings.view`   |
| `POST /api/v1/domains`                       | `{ hostname }` → 201 `{ id }`; a pasted address (`https://…/path`) is fine; over the plan's limit: 402       | `business_admin.settings.manage` |
| `DELETE /api/v1/domains/{id}`                | `{ status: "removed" }`, or `"removing"` while it is taken off the hosting provider; stops serving at once   | `business_admin.settings.manage` |
| `POST /api/v1/domains/{id}/check`            | checks it now and returns it; at most every 30 seconds (429)                                                 | `business_admin.settings.manage` |
| `PUT /api/v1/domains/primary`                | `{ domainId }` (null: the free address) → 204; a working domain only (409)                                   | `business_admin.settings.manage` |
| `GET /api/v1/admin/domains?status=&q=&page=` | every business's, 50 a page, failing ones first, with counts; `status`: `all`, `problems` or a status        | platform admin with MFA          |
| `POST /api/v1/admin/domains/{id}/check`      | checks it now → 204                                                                                          | platform admin with MFA          |
| `DELETE /api/v1/admin/domains/{id}`          | `{ reason }` (3 to 500 characters) → `{ status }`; audited, and the owners are told the reason               | platform admin with MFA          |
| `GET /api/internal/domains/check`            | the domain job: up to 20 due domains a run; `Authorization: Bearer $CRON_SECRET`; every 10 minutes           | the scheduler                    |

- **Steps:** waiting for the TXT record (`pending_verification`) → verified, being connected to the hosting provider (`verified`) → waiting for DNS and the certificate (`ssl_pending`) → working (`active`). The job takes a domain as far as it can in one run, so a domain whose records are all in place works after one check.
- **Proving it's theirs:** a TXT record `_makerzone-verify.<domain>` with a token shown on the page. The DNS records that point the domain here (a CNAME for a subdomain, A records for the top of the zone) come from the hosting provider, not from code, and show once it has answered. The hosting provider may ask for one more record if the domain was used on it before; the page lists that too.
- **Checks:** new domains every 5 minutes for an hour, then every 30 minutes for a day, then every 6 hours for two weeks, then only on **Check now**. Working domains every 6 hours: the TXT record must still be there, the hosting provider must still have the domain and its DNS, and `https://<domain>/api/health` must answer as this app. On the first failure the owners are told (in-app and email); after 4 in a row the domain is **not in use** (and stops being the main address) and they are told again. It works again by itself once a check passes. A DNS lookup that fails (rather than finding no record) doesn't count against a domain.
- **Main address:** making a working domain the main one sends page visits on the business's other addresses there (301, kept by browsers for an hour only; API calls and form posts are served where they arrive). Removing the domain, or it stopping working, makes the free address the main one again.
- **Plans:** the `custom_domains` usage limit. Starter: none; Growth: 1; Professional: 3; Enterprise: unlimited (at most 10). Pending domains count. Changing the plan doesn't remove domains; a downgrade is refused while there are more than the new plan allows (the usual gauge check).
- **Squatting:** a pending domain holds nothing. Another business may add the same domain, and whichever verifies the TXT record first gets it; the other's copy can't be verified and says so. A verified domain can't be added by anyone else.
- **Hosting provider:** Vercel, with `DOMAINS_VERCEL_TOKEN` (a token that can manage the project's domains), `DOMAINS_VERCEL_PROJECT_ID` (`prj_…`) and, for a team project, `DOMAINS_VERCEL_TEAM_ID` (`team_…`). Without them, domains are verified but wait to be connected ("Waiting for MakerZone to connect the domain"), so nothing breaks before the account is set up.
- **Locally:** under `next dev` without the Vercel settings, a stand-in connects domains at once, and `.test` domains pass the TXT check. Add `127.0.0.1 book.glow.test` to your hosts file, add `book.glow.test` in Settings → Domains, press **Check now**, and open `http://book.glow.test:3000`.
- **Who:** `business_admin.settings.manage` (owners and admins) adds, removes and checks; anyone with `business_admin.settings.view` sees them. Every change is audited (`domain.added`, `domain.verified`, `domain.activated`, `domain.deactivated`, `domain.primary_set`, `domain.removal_requested`, `domain.removed`, `domain.removed_by_support`).
- **Tests:** pgTAP `096_custom_domains`; `tests/integration/custom-domains.test.ts`; unit tests for the job's steps, the Vercel adapter (a stand-in `fetch`), the DNS and HTTPS checks and the redirect; component tests for the settings page.

## White label (Task 12.5)

A business's [branding](#branding) shows everywhere its customers and team meet it (§18.3). Code: `src/modules/tenants/branding.ts` (`brandingImagePath`, `teamSignInPath`), `services/branding.ts`, `src/services/email/html.ts` (the email frame), `src/modules/auth/services/auth-emails.ts` and `send-email-hook.ts`; migration `20270116090000`.

| Where                        | What it shows                                                                                                                          |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Its site, booking and portal | the logo (else its first letter) in the header, its colour, its name in browser tabs and its favicon                                   |
| Team sign-in                 | `app.<platform>/login?business=<slug>`: its logo, name and colour; no sign-up link. Its own `/login` (any of its addresses) leads here |
| Team invitations             | from its sender name, with its logo, name and colour; no mention of MakerZone                                                          |
| Notification emails          | the same frame (`renderEmail`), now with the logo                                                                                      |
| Auth emails                  | password reset, email change and the rest, through the Send Email Hook: in its branding for its own team, else MakerZone's             |
| Invoice PDFs                 | the logo, colour and footer, as before ([PDF invoices](#pdf-invoices))                                                                 |

| Endpoint                                      | Does                                                                                                                                                                                                                             |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/branding/{slug}/{logo\|favicon}?v=` | the image of an active business, to anyone, on any of our hosts; 404 without one. With the current `v`: cached for a year (`immutable`); otherwise for 5 minutes. `Cross-Origin-Resource-Policy: cross-origin` for email clients |
| `POST /api/hooks/auth/send-email`             | Supabase's Send Email Hook (Standard Webhooks signature); 200 `{}` once sent, else `{ error: { http_code, message } }`: 401 bad signature, 400 not a payload, 500 not sent. 404 without `SUPABASE_AUTH_EMAIL_HOOK_SECRET`        |
| `GET <business host>/login`                   | 307 to the team sign-in                                                                                                                                                                                                          |

- **Versions:** the public site (`public_site_by_slug` / `_by_hostname`) carries `logo_version` and `favicon_version`: the first 12 hex characters of the md5 of the file's id. They change with the image and say nothing about where it is stored. `branding_image(slug, kind)` (service role only) gives the path behind them; the images stay in the private bucket and the route streams them.
- **Team sign-in:** session cookies belong to the app host, so the team signs in there, not on the business's host. After signing in (and after the authenticator code, when there is one) the business opens if the person works there; otherwise their remembered business stays. **Forgot password?** keeps `?business`, and so does the reset link. The top bar keeps the MakerZone mark: the workspace itself is MakerZone's (§18.3 💡).
- **Auth emails:** Supabase hands each auth email (sign-up, invite, magic link, password reset, email change, re-authentication and the security notices) to the hook, which writes it and sends it through Resend. Links are Supabase's own verify links (`/auth/v1/verify?token=…&type=…&redirect_to=…`), as its default templates make them, so nothing after the click changes. A secure email change is two emails: the current address confirms with `token_hash_new`, the new one with `token_hash` (Supabase's names are the other way round).
- **Whose branding:** a link that names a business (`&business=<slug>` in its redirect) is branded only when the person it goes to is an active or invited member of that active business (`auth_email_branding`). Anyone can ask for a reset naming any business, so its branding never reaches anyone else. Everything else is MakerZone's.
- **Turning the hook on** (once per Supabase project): see the [deploy runbook](docs/runbooks/deploy.md#branded-auth-emails-send-email-hook). Without it, Supabase sends its own emails, as before. With it, Supabase's SMTP settings are no longer used, so Resend must be set up (`RESEND_API_KEY`, `EMAIL_FROM`).
- **Tests:** pgTAP `097_white_label`; `tests/integration/white-label.test.ts` (the image route after an upload, the signed hook branded for the owner only); unit tests for the signature, the emails, the hook, the routes, the invitation and notification emails and the team sign-in.

## Access guard

Every workspace route and action loads the request context once, then checks access:

```ts
export const POST = route(async (request) => {
  const ctx = await getRequestContext(request); // getActionContext() in Server Actions
  const { warnings } = requireAccess(ctx, {
    module: "appointments",
    permission: "appointments.appointment.create",
    branchId: "active", // or a branch id; omit for business-wide actions
    quota: { metric: "appointments_per_month" }, // create actions only
  });
  return createAppointment(ctx.client, ctx.tenant.id, input);
});
```

- **Loading the context:** `getRequestContext` (`src/modules/tenants/services/request-context.ts`) makes one `access_context()` call. It returns:
  - membership and branch scope
  - permissions
  - the subscription
  - entitlements and enabled modules
  - feature flags
  - usage
- **The guard:** `requireAccess` (`src/modules/tenants/access.ts`, pure) runs the §14 checks in order:

| #   | Check                                                                           | Fails with                                                                               |
| --- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1   | signed in                                                                       | `401 UNAUTHENTICATED`                                                                    |
| 2   | active member of an active business                                             | `403 NOT_A_MEMBER`                                                                       |
| 3   | subscription status (§16.2; dates that have passed count before the jobs run)   | `402 SUBSCRIPTION_INACTIVE` (suspended / expired), `402 SUBSCRIPTION_READ_ONLY` (writes) |
| 4   | module in the plan, and `feature` if given (core modules always)                | `403 MODULE_NOT_ENTITLED`                                                                |
| 5   | module turned on (core modules always)                                          | `403 MODULE_DISABLED`                                                                    |
| 6   | `flag` on, if given                                                             | `404 FEATURE_DISABLED`                                                                   |
| 7   | permission held                                                                 | `403 FORBIDDEN`                                                                          |
| 8   | branch in the member's scope                                                    | `403 FORBIDDEN`                                                                          |
| 9   | `quota`: hard limit not passed; at the soft limit it returns `warnings` instead | `402 QUOTA_EXCEEDED`                                                                     |

- **Not the only check:** the guard is the app's check. RLS and the database functions check membership, permissions and limits again on every query.
- **`GET /api/v1/me/context`** returns the same snapshot, so clients can show or hide features.

### Usage and plan limits

`app_private.current_usage()` counts what the plan limits, live, for the guard, the subscription page, Super Admin's entitlements and usage alerts (Task 6.13):

| Metric                   | Counted as                                                 | Held to the hard limit by (database)                                                                                  |
| ------------------------ | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `users`                  | active members                                             | `create_invitation`, `accept_invitation`, reactivating a member (`check_user_limit`, MZ016)                           |
| `branches`               | active branches                                            | `create_branch`, reactivating one (`check_branch_limit`, MZ012)                                                       |
| `customers`              | live customers                                             | `create_customer` (also each row of an import) (MZ016)                                                                |
| `products`               | live products (not their variants)                         | `create_product` (MZ016)                                                                                              |
| `storage_bytes`          | the size of the business's live files                      | `prepare_file_upload` (before any bytes are sent) and a trigger on `public.files` whenever a file is recorded (MZ016) |
| `appointments_per_month` | appointments booked this calendar month (`usage_counters`) | a trigger on `public.appointments` whenever one is booked (`count_appointment_usage`, MZ016)                          |

- **Invitations:** pending ones don't count; an invitation accepted when the business is full is refused and stays open for later.
- **Storage:** the trigger takes the business's row lock, so two uploads at once can't both fit in the last space; an upload refused when recorded is deleted from storage. Removed files stop counting at once (their objects go with the cleanup job). `POST /api/v1/files/upload-url` passes the file's size to the guard (`quota: { metric: "storage_bytes", add: size }`) and returns `warnings` at the soft limit.
- **Appointments (Task 7.12):** each booking adds one to the counter of the business's calendar month at that moment (`app_private.usage_period`, its own time zone), in the same transaction, however it is booked. Cancelled and no-show appointments still count. Over the hard limit the booking is refused and not counted; two bookings at once queue on the counter row. Appointments are never deleted, so the counter can't drift; the months before the migration were counted from `created_at`. `POST /api/v1/appointments` also asks the guard (`quota: { metric: "appointments_per_month" }`) and returns `warnings` at the soft limit, which the calendar shows after booking.
- **Alerts and upgrade prompts:** a banner, messages to the owners and links to the plan, as limits get close ([Task 9.7](#usage-alerts-and-upgrade-prompts-task-97)).
- **Messages** say the limit in its own words: "Your plan allows 1 GB of file storage", "3 users", "1,000 customers", "500 appointments per month" (`describeLimit`).
- Other metrics (messages, transactions per month) are read from `usage_counters` until their modules count them.
- **Audit:** `auditService.record(ctx, { action: "customer.exported", entityType: "customer", changes })` (`@/modules/audit/server`) writes through `write_audit_log()`. The actor is always the signed-in user, and sensitive keys are redacted. Database functions also write their own audit rows.

## Notifications

Email (Resend), in-app, SMS (MSG91) and WhatsApp (Meta's Cloud API), through one queue (§8.F, §20):

1. **Queue.** Database functions and triggers call `app_private.enqueue_notification` in the same transaction as the change. Server code uses `notificationService.enqueue()` (`@/modules/notifications/server`). Use `dedupeKey` to queue something at most once.
2. **Send.** The dispatcher claims due rows (row locks, so concurrent runs are safe) and renders the template. It then sends the email, SMS or WhatsApp message, or delivers the in-app notification, and records the outcome.
3. **Retry.** A failure waits 2, 4, 8, … minutes (at most an hour) and tries again. After 5 attempts, or a permanent error such as a missing template or a number the provider refuses, the notification is `dead` and an error is logged.
4. **Log.** Every status change goes into `notification_logs`.

**Templates:** `notification_templates`, per event + channel + locale.

- Platform defaults have `tenant_id = null`; a business can override them.
- Text uses `{{variable}}` placeholders, filled from the payload, `business_name` and `app_url`.
- HTML emails escape every value and carry the business name and colour. In-app links can only be app paths (`/…`).

**Events so far:**

- `tenant.welcome`: email + in-app to the owner of a new business.
- `invitation.accepted`: in-app to the person who sent the invitation.
- `usage.warning`, `usage.at_limit`: email + in-app to the owners when the business reaches a plan's warning level or limit ([Usage alerts](#usage-alerts-and-upgrade-prompts-task-97)). Variables: `plan_name`, `limit`, `used`, `until`.
- `appointment.reminder`: to the customer before their appointment, by email and by WhatsApp or SMS ([channels](#channels-preferences-and-consent-task-102)). Queued ahead (`send_at`) and cancelled when the appointment changes ([Appointments](#appointments)). Variables: `customer_name`, `date`, `time`, `services`, `branch_name`, `branch_phone`, `contact`.

**Running the dispatcher:**

- **Right after a request** that queued something (creating a business, accepting an invitation), using `after()`.
- **On a schedule:** `GET /api/internal/notifications/dispatch` with `Authorization: Bearer $CRON_SECRET`. Without `CRON_SECRET` this route returns 404, except under `next dev`, where you can open it to send manually.
- **Setting up the schedule:** call the route at least every 5 minutes.
  - Use a Vercel Cron job (Hobby runs at most once a day; every minute needs Pro) or Supabase `pg_cron` + `pg_net`.
  - Without a schedule, retries wait until the next request that triggers a dispatch.
  - Appointment reminders need the schedule: they are due at their `send_at`, not right after a request, so they go out on the first run after that.
  - In production, each run checks in with the Sentry cron monitor `notifications-dispatch`. Sentry alerts when runs stop or fail ([monitoring runbook](docs/runbooks/monitoring.md)).

**API:** `GET /api/v1/notifications` (`?unreadOnly=true`) returns your in-app notifications and the unread count. `PATCH /api/v1/notifications` with `{ ids }` or `{ all: true }` marks them read.

### SMS and WhatsApp (Task 10.1)

Adapters in `src/services/messaging`, behind the `SmsProvider` and `WhatsAppProvider` interfaces (§25), so a provider can be swapped without touching the dispatcher:

| Channel    | Provider                             | Env                                                 | Sends                                                      |
| ---------- | ------------------------------------ | --------------------------------------------------- | ---------------------------------------------------------- |
| `sms`      | MSG91, v5 Flow API                   | `MSG91_AUTH_KEY`                                    | a template registered on DLT and MSG91, variables by name  |
| `whatsapp` | Meta WhatsApp Cloud API, Graph v25.0 | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | a template Meta approved, variables as `{{1}}`, `{{2}}`, … |

- **Recipients:** a phone number in E.164 (`+919876543210`), in `notifications.recipient_phone`. Queue with `p_recipient_phone` (SQL) or `phone` (`notificationService.enqueue`).
- **Templates:**
  - Both channels can only send registered templates: Indian SMS must use DLT templates, and WhatsApp messages a business starts must use templates Meta approved.
  - So a `notification_templates` row for `sms` or `whatsapp` holds our copy of the text, plus `provider_template_id`: MSG91's template id, or the WhatsApp template's name.
  - Until `provider_template_id` is set, the message isn't sent and is `dead` at once.
  - The variables in the body, in order of first use, are what each provider gets. MSG91 takes them by name, so its template uses `##customer_name##`. WhatsApp takes them in order, so `{{customer_name}}` is `{{1}}`, and so on.
  - Meta refuses templates that start or end with a variable.
- **Registering:**
  1. Register the platform texts (`appointment.reminder` so far) on DLT/MSG91 and with Meta.
  2. Once each is approved, a Super Admin enters its id on the **Templates** page of the Super Admin portal ([Task 10.3](#template-management-task-103)).
  3. WhatsApp uses the language of the template row that was used, so an `en` template is approved as `en`.
- **Without the keys:** in development the message (number and text) is written to the log. Elsewhere sending fails and is retried, as with email.
- **Failures:**
  - **Dead at once:** errors that sending again can't fix, such as an invalid number, an unknown template, or a missing parameter.
  - **Retried:** outages, rate limits, and token or key problems.
  - Meta's error details become the notification's `last_error`.
- **Who gets them:** see [Channels, preferences and consent](#channels-preferences-and-consent-task-102).
- **Delivery reports:** see [Delivery reports](#delivery-reports-task-104).
- **What each message costs:** see [Messaging credits and quotas](#messaging-credits-and-quotas-task-105).
- **Open decision (plan §34, question 9):** the providers are defaults that can be changed, not choices the plan made: MSG91 for SMS, and Meta directly rather than a BSP for WhatsApp. MSG91's documentation could not be read when this was written, so its request shape (`POST /api/v5/flow` with `authkey`, `template_id`, `recipients[].mobiles`) comes from its v5 Flow API as known before. Check it against the account's API page before going live. Success counts only when MSG91 answers `type: "success"`.

### Channels, preferences and consent (Task 10.2)

Who gets what, on which channel (§8.F, A11). The rules live in the database, where messages are queued (`app_private.enqueue_notification`): a message the recipient turned off, or a message to a customer on a channel the business doesn't use, is not queued. `notificationService.enqueue()` then returns `null`.

- **The business's channels** (`tenant_notification_channels`, Settings → Notifications):
  - Email is on and SMS and WhatsApp are off until turned on. They apply to every message to customers.
  - A channel can only be turned on once MakerZone can send on it (the provider keys are set, or under `next dev`). Turning one off is always possible.
  - Each change is audited (`notification_channel.changed`).
  - Needs `notifications.template.manage` (Owner, Admin). Anyone with `notifications.template.view` sees the settings.
- **What a customer accepts** (`notification_preferences` with `customer_id`, the customer's page → Messages):
  - Email and SMS go unless the customer said no. Reminders and booking messages are transactional (A11).
  - WhatsApp goes only once the customer agreed, as Meta requires.
  - Staff record the answer (`core.customer.update`). The row keeps who (`updated_by`), when (`updated_at`) and how (`source: staff`), and the change is audited (`customer.channel_changed`).
  - A WhatsApp STOP or an email marked as spam withdraws it too (`source: reply`, [Task 10.4](#delivery-reports-task-104)).
  - Offers still need `customers.marketing_consent`.
- **Appointment reminders** go by email, and by one message to the phone:
  - WhatsApp when the business uses it, its template is approved (`provider_template_id`) and the customer agreed.
  - Otherwise SMS, when the business uses it and its DLT template is registered.
  - Never both.
  - They follow every change: the business's channels, the customer's answers, their phone number, and a template being registered or withdrawn (`app_private.sync_tenant_reminders`, `sync_customer_reminders`). A reminder that is still right is kept.
- **Your own notifications** (`notification_preferences` with `user_id`, Settings → Notifications, or "Notifications" in the header): each member can turn off, per channel and per business, these events:
  - online bookings (`booking.online`);
  - accepted invitations (`invitation.accepted`);
  - payment receipts (`subscription.payment_received`);
  - plan-limit warnings (`usage.warning`).

  Account, billing and limit-reached messages can't be turned off. The list is `app_private.optional_notification_events()`, kept in step with `USER_NOTIFICATION_EVENTS`.

**API:**

| Endpoint                                             | Who                             | What                                                                             |
| ---------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------- |
| `GET /api/v1/notification-settings`                  | `notifications.template.view`   | `{ data: [{ channel, enabled, remindersReady, available, updatedAt }] }`         |
| `PATCH /api/v1/notification-settings`                | `notifications.template.manage` | `{ channel, enabled }`; 409 when the platform can't send on it                   |
| `GET /api/v1/me/notification-preferences`            | any member                      | `{ data: [{ eventKey, label, description, channels: [{ channel, enabled }] }] }` |
| `PATCH /api/v1/me/notification-preferences`          | any member                      | `{ eventKey, channel, enabled }`; 422 for events that can't be turned off        |
| `GET /api/v1/customers/{id}/notification-channels`   | `core.customer.view`            | `{ data: [{ channel, accepted, recordedAt, source }] }`                          |
| `PATCH /api/v1/customers/{id}/notification-channels` | `core.customer.update`          | `{ channel, accepted }`                                                          |

- **What each message costs the business:** see [Messaging credits and quotas](#messaging-credits-and-quotas-task-105).
- **Not yet:** WhatsApp agreement when booking online, and customers choosing for themselves (the [customer portal](#customer-portal-task-108) signs them in; choosing comes later).

### Template management (Task 10.3)

The texts of the messages, per event, channel and language (§8.F). The dispatcher uses a business's own active template, else the platform's, so a change applies from the next message sent, including messages already queued.

- **A business's own texts** (Settings → Notifications → Emails to customers):
  - Only the emails its customers get: `appointment.reminder` and `booking.received` (`app_private.editable_notification_templates()`, kept in step with `CUSTOMER_TEMPLATES`). They come in the languages the platform has (English so far).
  - Each shows the default text, a preview with sample details and the business's name, and **Use the default text** to go back.
  - Needs `notifications.template.update` (Owner, Admin); anyone with `.view` sees them. Every save and reset is audited (`notification_template.saved`, `notification_template.reset`, with the text before).
  - **Not SMS or WhatsApp:** those texts must match templates registered with DLT and Meta on MakerZone's account, so only Super Admins change them.
- **Variables:** a text may use only the variables its event has: those its platform templates use (any channel), plus `business_name` and `app_url`. The database refuses any other (`app_private.check_template_text`) and names those it has. The editor warns as you type.
- **Other rules:** a subject is one line of at most 200 characters, and a message at most 10,000. A WhatsApp text is at most 1024 characters and can't start or end with a variable (Meta's rules).
- **The platform's templates** (Super Admin portal → **Templates**, FR-SA-11):
  - Every event, channel and language, with how many businesses use their own text.
  - Super Admins change the text, register an SMS or WhatsApp template (`provider_template_id`: MSG91's template id, or the WhatsApp template's name) and turn a template off. Every change needs a reason and is audited (`notification_template.updated`). Support Admins see them.
  - The form gives each SMS or WhatsApp text's variables in the order to register them. It warns when the text of a registered template changes: register the new text and enter its id, or clear the id until it is approved.
  - Registering or withdrawing a reminder template moves upcoming reminders (see [Channels](#channels-preferences-and-consent-task-102)).

**API:**

| Endpoint                                                     | Who                             | What                                                                                            |
| ------------------------------------------------------------ | ------------------------------- | ----------------------------------------------------------------------------------------------- |
| `GET /api/v1/notification-templates`                         | `notifications.template.view`   | `{ data: [{ eventKey, channel, locale, label, description, variables, default, custom }] }`     |
| `PUT /api/v1/notification-templates/{eventKey}/{channel}`    | `notifications.template.update` | `{ locale?, subject, body }`; `{ data }`; 422 for a variable the event doesn't have             |
| `DELETE /api/v1/notification-templates/{eventKey}/{channel}` | `notifications.template.update` | `?locale=`: back to the default; `{ data }`                                                     |
| `GET /api/v1/admin/notification-templates`                   | platform admins                 | `{ data: [{ id, eventKey, channel, locale, subject, body, providerTemplateId, isActive, … }] }` |
| `PATCH /api/v1/admin/notification-templates/{id}`            | Super Admins                    | `{ subject, body, providerTemplateId, isActive, reason }`                                       |

- **Not yet:** texts in other languages (the platform has English only), and businesses' own SMS/WhatsApp texts (they would need their own DLT and WhatsApp accounts).

### Delivery reports (Task 10.4)

What happened to a message after the provider took it (§8.F delivery tracking). Each provider posts reports to its webhook. The route checks the report came from the provider before anything else. Each report is stored once (`webhook_events`, unique per provider and report) and applied once, by the provider's id for the message (`notifications.provider_message_id`, saved when it was sent).

| Webhook                     | Provider        | Checked with                                                                  | Env                                                    | Reports used                                                                                  |
| --------------------------- | --------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `POST /api/webhooks/resend` | Resend (email)  | Svix signature (`svix-id`, `svix-timestamp`, `svix-signature`), ±5 minutes    | `RESEND_WEBHOOK_SECRET` (`whsec_…`)                    | `email.delivered`; `email.bounced`, `.failed`, `.suppressed`; `email.complained`              |
| `POST /api/webhooks/sms`    | MSG91 (SMS)     | a token in the URL (`?token=`) or the `x-webhook-token` header                | `MSG91_WEBHOOK_TOKEN`                                  | delivered (`1`, `DELIVERED`); failed, rejected, NDNC, blocked (`2`, `9`, `16`, `17`)          |
| `/api/webhooks/whatsapp`    | Meta (WhatsApp) | `X-Hub-Signature-256` (the app secret); GET answers Meta's subscription check | `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | statuses `delivered`, `read`, `played`, `failed`; a reply of STOP (only this number's events) |

Without its env, a webhook answers 404. It answers 401 to a bad signature or token, 422 to a body that isn't a report, and 200 `{ received, applied, ignored, duplicates }` otherwise.

- **What a report does** (`record_notification_delivery`, service role only):
  - `sent` → `delivered`: the recipient got it. A WhatsApp "read" counts too.
  - `sent` or `delivered` → `bounced`: the provider couldn't deliver it. Its reason becomes `last_error`.
  - Reports only move a message forward: a late "delivered" after a bounce changes nothing. Each change is logged in `notification_logs`.
  - An appointment reminder follows its message: delivered stays "sent", and bounced becomes "failed".
- **Complaints:** a customer who marks an email as spam no longer gets email from that business. Their consent is withdrawn (`source: reply`, audited as the system, `customer.channel_changed`), and their upcoming email reminders are cancelled. A team member's complaint is only logged.
- **STOP on WhatsApp** (`record_whatsapp_opt_out`):
  - A reply that is only STOP (or "stop all", "unsubscribe", "opt out"), typed or tapped, withdraws WhatsApp consent with every business the number is a customer of. The platform's one number sends for all of them, so the customer can't tell them apart.
  - Their reminders fall back to SMS where the business uses it. The customer's page says "No since …, at their request".
  - Only staff (or later the customer portal) can record a new yes.
- **Failures and retries:**
  - A report that fails is marked `failed` and the delivery is answered 500, so the provider sends it again. Reports already applied are skipped next time.
  - A report can arrive before the dispatcher saved the provider's id. A report for an unknown message is retried for 10 minutes, then ignored: it belongs to someone else, such as another environment on the same account.
  - Reports older than 72 hours are dropped as replays.
- **Setting up:**
  - **Resend:** Webhooks → add `https://<app>/api/webhooks/resend` with the events above, and copy its signing secret.
  - **MSG91:** set the delivery-report webhook to `https://<app>/api/webhooks/sms?token=<MSG91_WEBHOOK_TOKEN>`, using a long random token (`openssl rand -hex 24`). The token is in the URL, so it appears in the hosting provider's access logs. Rotate it if those logs are shared.
  - **Meta:** App → WhatsApp → Configuration → Webhook: the callback URL `https://<app>/api/webhooks/whatsapp` and your verify token, then subscribe to `messages`. The app secret is under App settings → Basic.
- **Open decision:** MSG91's documentation couldn't be read (like Task 10.1), so its report format (`requestId`, `report[].number/status/desc`, as JSON or a form field `data`) follows its long-standing format, and the parser accepts a few variants. Check a real report before relying on SMS statuses.
- **Not yet:** opens and clicks (not tracked).

### Messaging credits and quotas (Task 10.5)

Every SMS and WhatsApp message costs MakerZone money (plan §34), so each one is paid for before it is sent. Emails are not counted.

- **Paying for a message** (`charge_message`, called by the dispatcher right before the provider, service role only):
  1. **The plan's allowance for the month:** `sms_per_month` and `whatsapp_per_month`. Starter includes none, Growth 500 of each and Professional 2,000. Super Admin overrides and quota packs change it, as for every limit. It is counted in `usage_counters` for the business's month, in its time zone.
  2. **Then the business's credits for that channel** (`messaging_credits`): one credit pays for one message, and credits don't expire.
  3. **Else the message isn't sent.** It goes dead with "SMS is paused: this month's SMS messages are used up and there are no credits left". The owners are told in the app and by email (`messaging.paused`), once a month per channel.
- **Only while the business may use the platform:** an active business whose subscription is trialing, active, past due, in grace or read only. When suspended, expired or closed, nothing is sent. Without this check, an expired subscription (no plan limits) would send without limit.
- **Charged once:** the charge is saved on the message (`notifications.charged_to`: `allowance` or `credit`, and `charged_period`), so a retry doesn't pay again.
- **Given back:** if the message is never sent, its allowance or credit comes back (trigger `refund_message_charge`). That covers dead (the provider refused it) and cancelled (a reminder no longer needed). A bounced message is not given back, because the provider charges for it.
- **Credits:** Super Admins add them (a top-up paid outside the app) or take them away (a correction, never below 0), with a reason. Each change is audited (`messaging_credits.granted`).
  - Every change to a balance is in `messaging_credit_entries`: granted ±n, used −1 or refunded +1, with the message it was for.
  - Messages paid with credits don't count in the month's allowance, so usage alerts stay about the plan.
- **The business sees it** in Settings → Notifications, under SMS and WhatsApp. For example: "This month: 120 of 500 included · 40 credits left", or "Not included in your plan, and no credits: these messages aren't sent." `GET /api/v1/notification-settings` adds `usage: { used, allowance (null: no limit), credits }` for SMS and WhatsApp (null for email).
- **Super Admin:** the business page has a **Messaging credits** panel: what's left and what was used this month per channel, and the latest grants. Super Admins add or take away credits there.

| Endpoint                                            | Who             | Body / response                                                                                                                                    |
| --------------------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/admin/tenants/{id}/messaging-credits`  | platform admins | `{ data: { balances: [{ channel, balance, usedThisMonth, updatedAt }], grants: [{ id, channel, amount, balanceAfter, reason, by, createdAt }] } }` |
| `POST /api/v1/admin/tenants/{id}/messaging-credits` | Super Admins    | `{ channel: sms \| whatsapp, amount (±1 to 1,000,000), reason }` → `{ data: { balance } }`; 422 when it would go below 0                           |

Tests: `dispatcher.test.ts` (refused messages aren't sent), `preferences.test.ts`, `channel-settings.test.tsx`, `messaging-credits.test.ts`, `credits-form.test.tsx`, pgTAP `079_messaging_credits` (allowance, credits, once a month, retries, giving back, no limit, subscription, what the business and admins see, audit), and the integration tests `admin-mfa` and `messaging-channels`.

- **Open decision:** businesses can't buy credits themselves yet. That needs one-time Razorpay payments and a GST invoice per pack, which can come with self-service credit packs. Until then, a Super Admin adds them after payment.

## Super Admin portal

The portal lives on `admin.<platform>` (`http://admin.localhost:3000` locally). The proxy serves that host from `src/app/super-admin/`, which no other host can reach. Sign-in pages (`/login`, `/forgot-password`, …) and `/api/*` are served there as usual.

**Access:**

1. Signed in. Otherwise you go to `/login`.
2. An active platform admin (`platform.platform_admins`). Otherwise 404: the portal does not reveal itself.
3. Two-step verification passed in this session (TOTP, session level `aal2`). Otherwise you go to `/mfa`, which sets up an authenticator app the first time (QR code, or the key typed in) and then asks for a 6-digit code.

The same checks protect `/api/v1/admin/*` through `getAdminContext(request, { roles })` (`@/modules/saas/server`). It returns 404 for non-admins, `403 MFA_REQUIRED` before MFA, and 403 for a role that isn't allowed. The database functions check again with `app_private.is_platform_admin()`, which also requires `aal2`. Platform admins do not bypass RLS.

**Dashboard** (`/`, `GET /api/v1/admin/dashboard`, FR-SA-01): businesses by status, trials ending within 7 days, paying businesses, MRR/ARR, sign-ups over 7 and 30 days with a daily chart, 30-day churn, failed payments in 30 days, notification and outbox health, and the latest sign-ups. All of it comes from one `admin_dashboard()` call, which refuses anyone who is not a platform admin with MFA. MRR, ARR and the paying count are for Super Admins: Support Admins see active plans instead (§15.3). The numbers are counted as on the Revenue page (below). Open tickets show a dash until support (CR) exists.

**Businesses** (`/tenants`, FR-SA-02):

- **List:** search by name, address, legal name or owner email, filter by status, newest first, with cursor pages.
- **Detail page** (`/tenants/{id}`): profile, owner, subscription, team and usage, modules, domains and recent activity. Every view is recorded in the audit log (`tenant.viewed`, actor = the admin).
- **Status changes:** Super Admins can **suspend**, **reactivate** or **close** a business, always with a reason. The change is audited with before/after and the reason, and the owner is emailed when the business is suspended or reactivated. Suspended and closed businesses lose workspace access and their public pages straight away.
- **Support Admins** can view but not change status.
- **API:** `GET /api/v1/admin/tenants`, `GET /api/v1/admin/tenants/{id}`, `POST /api/v1/admin/tenants/{id}/suspend|activate|close` `{ reason }`.

**Payments** (`/payments`, FR-SA-08, Task 9.9): every subscription payment, newest first, for Super and Support Admins.

- **Each row:** when it was paid (India time) and its Razorpay id, the business, what it paid for (the plan and cycle, and whether it was a first payment, an upgrade, a scheduled change or a renewal), the amount and method, the GST invoice number, and refunds with their status and credit note.
- **Filters:** search by business (slug, name or legal name) or by the exact payment id, and a date range (India dates, both days included). The totals above the table (payments, collected, refunded) cover everything the filters match, not just the page.
- **Invoices** aren't downloadable here: platform admins don't bypass RLS, so invoice PDFs stay on the business's own subscription page.
- **API:** `GET /api/v1/admin/payments?search=&from=&to=&limit=&cursor=` (`admin_list_payments()`).

**Revenue** (`/revenue`, FR-SA-09, Task 9.9): revenue analytics, for Super Admins only (§15.3).

- **Headline:** MRR, ARR, paying businesses, ARPU, 30-day churn and failed payments.
- **Months** (the last 12): revenue invoiced as a chart, and a table with payments, collected (GST included), refunded, revenue, GST, new paying businesses and churned ones.
- **Mix:** MRR by plan and by billing cycle.
- **How they're counted** (all GST-exclusive unless said otherwise):
  - _what a subscription is charged a month:_ its items (plan and add-ons, at the price set when the plan was assigned or paid for) × quantity, with yearly ÷ 12;
  - _paying:_ active, past due or in grace, and charged more than 0. Trials, complimentary plans and custom plans at 0 don't count;
  - _churned:_ a paying subscription that expired or closed. The churn rate is churned in 30 days ÷ (paying now + churned in 30 days);
  - _failed payments:_ renewals that failed or never came, i.e. moves to past due;
  - _revenue and GST:_ invoices less credit notes, by issue date; _new paying:_ a business's first online payment;
  - months are in India time.
- **API:** `GET /api/v1/admin/revenue?months=` (1–36, default 12; `admin_revenue()`).

**Modules** (`/modules`, FR-SA-03): the catalogue with each module's dependencies ("needs" / "needed by"), the plans that include it, and how many businesses have it.

- **Where data comes from:** names, kinds and releases come from the code registry (`pnpm db:catalog`).
- **What Super Admins change here:**
  - the **description**
  - switching a module **on or off** for every business. Core and platform modules are always on, and a module cannot be switched off while an active module needs it.
  - **dependencies**: hard (required) or soft (optional). Hard dependencies cannot form a loop.
- **On every change:** the affected businesses' entitlements are recomputed in the same transaction, and the change is audited. The catalogue sync never switches a module back on.
- **API:** `GET /api/v1/admin/modules`, `PATCH /api/v1/admin/modules/{key}` `{ description?, isActive? }`, and `PUT|DELETE /api/v1/admin/modules/{key}/dependencies/{requires}` `{ type }`.

**Plans** (`/plans`, FR-SA-05) and **add-on module prices** (FR-SA-04):

- **Details:** name, description, active/public/custom, trial / grace / read-only days, sort order. New plans start hidden.
- **Prices** per billing cycle, GST-exclusive. Prices are _versioned_: a change closes the current price and starts a new one, so the history and what subscribers agreed to are kept. Leave a price empty to stop offering that cycle.
- **Modules** the plan includes (sellable modules only; core modules are always included).
- **Limits:** a warning level and a hard limit per usage metric (empty = none).
- **Features:** `module.feature` keys with an optional value.
- **Add-on module prices:** what a business pays to add a module its plan doesn't include.
- **Who and how:** viewing is open to any platform admin; changes are Super Admin only and audited. Changes to modules, features and limits recompute the entitlements of every business on the plan straight away.
- **API:** `GET /api/v1/admin/plans` and `PUT /api/v1/admin/plans/{key}`; per plan `…/prices/{cycle}`, `…/modules`, `…/features/{feature}` and `…/limits/{metric}` (PUT, and DELETE where it applies); and `GET|PUT /api/v1/admin/module-prices[/{module}/{cycle}]`.

**Manual subscriptions** (on a business's page, FR-SA-06 / FR-SA-07). Super Admins can:

- **assign a plan** and billing cycle, which starts a paid period from today. A trial becomes paid, and the agreed price is recorded.
- **extend a trial** by 1–90 days.
- **comp** 1–366 free days. This also makes an overdue or read-only subscription active again.
- **add or remove add-on modules**, priced from the add-on list.

Every change needs a reason, goes into the subscription history and the audit log, and recomputes what the business can use straight away. Payments are taken offline for now (`provider = manual`); online billing comes later.

API: `GET /api/v1/admin/tenants/{id}/subscription`, `POST …/subscription/assign | extend-trial | comp`, and `PUT | DELETE …/subscription/addons/{module}`.

**Usage and limits** (Task 4.7):

- **On a business's page:** every module it can use and why (always on, in the plan, add-on, or needed by another module), plus every limit as usage against the enforced value, with the plan value and any override.
- **Overrides** (Super Admins): replace the plan's limit for one business with a warning level, a hard limit and an optional end date. A reason is required, the change is audited, and it is enforced straight away. When an override expires, the plan's limit applies again.
- **`/usage` page:** active businesses at or past a warning level or hard limit, the fullest first.
- **API:** `GET /api/v1/admin/tenants/{id}/entitlements`, `PUT|DELETE /api/v1/admin/tenants/{id}/limit-overrides/{metric}`, `GET /api/v1/admin/usage-alerts`.

**Feature flags** (`/flags`, FR-SA-12):

- **Flags:** key `area.name`, a description, a type and an optional module. Release and beta flags start off; kill switches start on.
- **Rules, highest priority first:**
  1. a rule for one **business** (by its address), for beta lists and opt-outs
  2. a rule for a **plan**
  3. a **global** rule, optionally a percentage rollout (a stable 0–99 bucket per flag and business)
  4. otherwise the flag's default
- **Check a business:** shows whether the flag is on for it, and which rule decided.
- **Who and how:** changes are Super Admin only and audited, and apply at once (the access guard reads flags on every request). Use `requireAccess(ctx, { …, flag: "area.name" })` in code. A deleted or unknown flag is off.
- **API:** `GET /api/v1/admin/flags`, `PUT|DELETE /api/v1/admin/flags/{key}`, `PUT /api/v1/admin/flags/{key}/rules`, `GET /api/v1/admin/flags/{key}/explain?business=`.

**Platform users** (`/users`, FR-SA-10):

- **Roles:** Super Admins have full control; Support Admins can view everything but change nothing.
- **What Super Admins can do:**
  - **add** someone who has signed up, by email
  - **change** another admin's role
  - **deactivate or reactivate** an admin (they lose the portal at once)
  - **reset MFA** for someone who lost their phone: the authenticators are removed through the Supabase Auth admin API, and they set up a new one at their next sign-in
- **Rules:** every change needs a reason and is audited. Nobody can change their own access, and the last active Super Admin always stays.
- **API:** `GET|POST /api/v1/admin/platform-users`, `PATCH /api/v1/admin/platform-users/{userId}`, `POST …/{userId}/reset-mfa`.

**Settings** (`/settings`, FR-SA-11): platform-wide configuration. Each setting is a known key with a checked value, and new settings arrive by migration:

- GST rate on platform invoices
- businesses one person may own
- email sender name
- support email and phone
- the **maintenance banner** (on/off, message, info / warning / critical)

Changes are Super Admin only, need a reason and are audited. The banner shows at the top of every page, including the business workspace, booking pages and this portal. It's cached for a minute, and the cache is cleared when the setting changes. Apps read it from `GET /api/v1/platform/notice`. Admin API: `GET /api/v1/admin/settings`, `PUT /api/v1/admin/settings/{key}` `{ value, reason }`.

**Templates** (`/templates`, Task 10.3): the platform's notification texts, and registering SMS and WhatsApp templates. See [Template management](#template-management-task-103).

**Audit log** (`/audit`, FR-SA-13): every recorded action across MakerZone, newest first, read-only.

- **Filters** (kept in the URL): business address, who (email), action (exact, or a prefix ending in `.` such as `tenant.`), a date range (whole days, India time), and platform or business actions.
- **Views hidden:** `*.viewed` rows are hidden unless included.
- **Details:** each entry opens to show the entity, IP / user agent, request id and the before/after changes. Sensitive values were already redacted when the entry was written.
- **Searches are audited too:** each search is recorded (`audit_log.viewed`, with its filters).
- **From a business page:** "See the full audit log" opens the viewer filtered to that business.
- **API:** `GET /api/v1/admin/audit-logs?business&actor&action&from&to&scope&views&limit&cursor` returns `{ data, nextCursor }`.

**The first Super Admin:** sign up in the app, then run:

```bash
pnpm admin:grant you@example.com              # or: … support@example.com support_admin
```

The script uses `.env.local`, so it acts on the dev project, and it is audited. Use it only for the first Super Admin; after that, add admins on the Platform users page.

**Supabase setup:** TOTP MFA must be enabled (Authentication → Multi-Factor → Authenticator app). It is on by default in cloud projects; for local and CI it is in `supabase/config.jsonc`. MFA attempts are recorded in `audit.auth_events` (`mfa_verified`, `mfa_failed`).

## Support tickets (Task 12.1)

A business asks MakerZone for help under **Help → Support** (`/support`); platform support answers under **Support** in the admin portal (`/support` on the admin host). Code: `src/modules/support`; the thread and status badges in `src/components/support`; migration `20270112090000`.

| Endpoint                                                                | Does                                                                                                                                                                        | Who                     |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `GET /api/v1/support/tickets?state=active\|done&page=`                  | `{ items, total, page, pageSize }`: the caller's tickets (all the business's with `support.ticket.update`), latest activity first, 25 a page                                | `support.ticket.view`   |
| `POST /api/v1/support/tickets`                                          | `{ category, priority?, subject, body }` → 201 `{ id }`; audited (`support.ticket_created`)                                                                                 | `support.ticket.create` |
| `GET /api/v1/support/tickets/{id}`                                      | the ticket with its conversation and history, without internal notes; support signs as "MakerZone support"                                                                  | `support.ticket.view`   |
| `PATCH /api/v1/support/tickets/{id}`                                    | `{ status: "closed" }`; 204                                                                                                                                                 | `support.ticket.view`   |
| `POST /api/v1/support/tickets/{id}/comments`                            | `{ body }` → 201 `{ id }`; a resolved ticket opens again, a closed one: 409                                                                                                 | `support.ticket.create` |
| `PUT /api/v1/support/tickets/{id}/rating`                               | `{ rating (1–5), comment? }`, once resolved or closed; 204                                                                                                                  | `support.ticket.view`   |
| `GET /api/v1/admin/support/tickets?state=&assigned=&tenantId=&q=&page=` | every business's tickets with `counts: { active, overdue, unassigned }`; `state` active (default), done or all; `assigned` me or none; `q` a subject, a business or `#1042` | platform admin with MFA |
| `GET /api/v1/admin/support/tickets/{id}`                                | the ticket with internal notes                                                                                                                                              | platform admin with MFA |
| `PATCH /api/v1/admin/support/tickets/{id}`                              | any of `{ status, priority, assignedTo }` (a platform admin, or null); 200 with the ticket; audited (`support.ticket_updated`)                                              | platform admin with MFA |
| `POST /api/v1/admin/support/tickets/{id}/comments`                      | `{ body, internal?, status? }` → 201 `{ id }`: a reply (`status` pending_customer by default, pending_internal or resolved) or an internal note; audited                    | platform admin with MFA |
| `GET /api/v1/admin/support/agents`                                      | `{ data: [{ userId, name, role }] }`: who a ticket can be assigned to                                                                                                       | platform admin with MFA |

- **A ticket:** a category (billing, technical, account, feature request, other), a priority (low, normal, high, urgent), a subject (3–200 characters) and a first message (up to 5000). Numbers count from 1001 across the platform (`#1042`).
- **Statuses:** `open` → `pending_internal` (waiting on support) / `pending_customer` (waiting on the business) → `resolved` → `closed`. A reply from the business moves it to waiting on support, and opens a resolved one again. A public reply from support moves it to waiting on the business unless support picks otherwise. A closed ticket takes no replies; support can reopen it by changing its status.
- **Internal notes** are for platform support only. The business never gets them, nor who a ticket is assigned to.
- **Reply times (SLA, CR basic):** support's first public reply is due within 4 hours (urgent), 8 (high), 24 (normal) or 72 (low). Changing the priority before then moves the due time. The admin list puts overdue unanswered tickets first, then by due time.
- **Told:** the person who opened the ticket, by email and in the app, when support replies (`support.ticket_replied`) or resolves it (`support.ticket_resolved`). They may turn off the in-app ones; the emails always come.
- **Satisfaction:** once resolved or closed, the business rates the help 1–5 with an optional comment. Support sees it on the ticket.
- **Who, in a business:** `support.ticket.create` opens tickets and replies. `support.ticket.view` sees one's own tickets. `support.ticket.update` (Owner, Business Admin) sees, closes and rates all the business's tickets. Support works whatever the subscription's state: a business whose plan lapsed may need help most. Platform admins (Super and Support Admins, with MFA) see and manage every ticket.
- **The dashboard:** "Open support tickets" now counts tickets not resolved or closed.
- **First, the help centre:** [articles and common questions](#help-centre-task-123) answer the usual ones (Task 12.3).
- **Tests:** pgTAP `093_support_tickets`; `tests/integration/support-tickets.test.ts`; unit and component tests.

### Ticket attachments (Task 12.2)

Either side adds screenshots or PDFs under **Files** on the ticket. Code: `src/modules/support/attachments.ts` and `services/attachments.ts`; the list and picker in `src/components/support/ticket-attachments.tsx`; migration `20270113090000`.

| Endpoint                                                                    | Does                                                                                                       | Who                     |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------- |
| `POST /api/v1/support/tickets/{id}/attachments/upload-url`                  | `{ mime, size }` → `{ path, uploadUrl, token, bucket, maxBytes }`: PUT the file there, straight to Storage | `support.ticket.create` |
| `POST /api/v1/support/tickets/{id}/attachments`                             | `{ path, name? }` → 201 `{ id }`: adds the uploaded file; the same path again gives the same id; audited   | `support.ticket.create` |
| `GET /api/v1/support/tickets/{id}/attachments/{attachmentId}/content`       | 302 to a 5-minute signed URL; `?download=1` saves it under its name; support's internal files: 404         | `support.ticket.view`   |
| `POST /api/v1/admin/support/tickets/{id}/attachments/upload-url`            | as above, for support                                                                                      | platform admin with MFA |
| `POST /api/v1/admin/support/tickets/{id}/attachments`                       | `{ path, name?, internal? }` → 201 `{ id }`: with `internal: true` only support sees it; audited           | platform admin with MFA |
| `GET /api/v1/admin/support/tickets/{id}/attachments/{attachmentId}/content` | 302 to a 5-minute signed URL to any file on the ticket                                                     | platform admin with MFA |

- **What:** PDF, PNG, JPEG or WebP, up to 10 MB each, 20 a ticket. A closed ticket takes no more (409); its files can still be downloaded. The ticket (`GET …/tickets/{id}`) lists them under `attachments`.
- **Checked twice:** the browser checks the type, size and first bytes before uploading. The server checks the path is the ticket's folder, reads the first bytes from Storage (MIME sniffing) and deletes an upload that isn't what its type says (422). The database records the type and size Storage saw, not what the caller said.
- **Where:** the private `tenant-files` bucket under `{tenant}/support/{ticket}/`. Members can't reach that folder with their own session; every download goes through the API and a signed URL.
- **Not the business's storage:** ticket files are kept apart from `public.files` and don't count towards the plan's file storage, so a business whose storage is full can still send a screenshot.
- **Tests:** pgTAP `094_support_attachments`; `tests/integration/support-attachments.test.ts`; unit and component tests.

## Help centre (Task 12.3)

Articles and common questions that answer the usual questions before anyone opens a ticket. Anyone can read them, signed out too. The pages are under `/help` (`src/app/help`), and on the help host (`help.<platform>`) they're at the root: `/articles/…` there is `/help/articles/…`. Platform admins write them under **Help centre** in the admin portal (`/help` on the admin host). Code: `src/modules/support/help.ts`, `services/help.ts`, `services/admin-help.ts`; migration `20270114090000`.

| Endpoint                                                    | Does                                                                                                                      | Who                     |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `GET /api/v1/help/categories`                               | `{ data: [{ slug, name, description, articleCount }] }`: the sections with something published, in order                  | anyone                  |
| `GET /api/v1/help/articles?q=&category=&topic=&limit=`      | `{ data: [{ slug, title, summary, category, topics, publishedAt, updatedAt }] }`: of a section, for a topic, or a search  | anyone                  |
| `GET /api/v1/help/articles/{slug}`                          | the article with its Markdown `body` and up to 5 `related` from its section; a draft or unknown article: 404              | anyone                  |
| `GET /api/v1/help/faqs?q=&category=&topic=&limit=`          | `{ data: [{ id, question, answer, category, topics, updatedAt }] }`, as above                                             | anyone                  |
| `GET /api/v1/admin/help`                                    | `{ categories, articles, faqs }`: everything, drafts too, with counts; articles without their bodies                      | platform admin with MFA |
| `POST /api/v1/admin/help/categories`, `PUT/DELETE …/{id}`   | `{ slug, name, description?, sort? }` → 201 `{ id }` / 204; deleting one with articles: 409 (its questions stay, unfiled) | platform admin with MFA |
| `POST /api/v1/admin/help/articles`, `GET/PUT/DELETE …/{id}` | `{ categoryId, slug, title, summary?, body, status?, topics?, sort? }` → 201 `{ id }` / the article with its body / 204   | platform admin with MFA |
| `POST /api/v1/admin/help/faqs`, `PUT/DELETE …/{id}`         | `{ categoryId?, question, answer, status?, topics?, sort? }` → 201 `{ id }` / 204                                         | platform admin with MFA |

- **Pages:** the home page (search, sections, common questions), `/help/categories/{slug}`, `/help/articles/{slug}`, `/help/search?q=` and `/help/topics/{topic}`. They work without JavaScript: search is a plain form and the questions open with `<details>`. Every page ends with **Contact support**, a new ticket in the workspace.
- **Contextual help:** `PageHeader` takes `help="<topic>"` and shows a **Help** link to `/help/topics/<topic>` (a new tab), which lists the articles and questions tagged with that topic. It's on the calendar, booking rules, business settings, users, roles, subscription, security and support pages. Topics are keys, not article addresses, so renaming an article doesn't break a link; the known ones are `HELP_TOPIC_HINTS`, and `HelpTopic` makes a typo a type error. **Help → Help centre** in the sidebar opens the home page.
- **Writing:** an article is in a section, has an address (filled in from its title until typed), a summary for lists and search, a Markdown body (up to 50,000 characters) and topics (up to 10). A question's answer is Markdown too (up to 5,000); a question without a section shows only on the home page and in search. Both are drafts until published, and lower **Order** comes first. Publishing the first time dates an article; later edits keep that date. The editor has a **Preview**.
- **Markdown:** `## headings`, paragraphs, `**bold**`, `*italic*`, `` `code` ``, lists, numbered steps, `> tips`, fenced code, `---` and `[links](…)`. No HTML: it shows as text (see the [security checklist](docs/security-checklist.md#xss)). Link inside the help centre with `/help/…` paths, which work on both hosts.
- **Search:** Postgres full-text search in English (so "booking" finds "book"), title before summary before body, plus a match on the start of a word in the title. 2 to 100 characters; best match first.
- **Caching:** what is published is cached for a few minutes under the `help-centre` tag; an admin change expires it at once. Searches aren't cached.
- **Starter content:** 4 sections, 7 articles and 5 questions, in the migration so every environment has them. We wrote them from how the app works today. **Have someone on the team read and correct them before launch.**
- **Who:** any platform admin with MFA (Super or Support Admin) writes, and every change is audited (`help.category_*`, `help.article_*`, `help.faq_*`).
- **Tests:** pgTAP `095_help_centre`; `tests/integration/help-centre.test.ts`; unit and component tests.

## Data export (Task 12.6)

A business's owner can take a copy of everything the business keeps here: **Settings → Your data** (`/settings/data`) → **Export all data** (§8.N, data portability). A background job writes it as ZIP files, and owners download them for 7 days. Code: `src/modules/privacy` (`exports.ts`, `services/exports.ts`, `services/export-job.ts`, `services/export-archive.ts`), the ZIP adapter `src/services/zip` (fflate); migration `20270117090000`.

| Endpoint                                  | Does                                                                                                                              | Who                |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `POST /api/v1/data-exports`               | → 202 `{ id }`: asks for an export and starts the job. One at a time (409 `CONFLICT`), 3 in 24 hours (429 `RATE_LIMITED`)         | an owner, past MFA |
| `GET /api/v1/data-exports`                | `{ exports: [{ id, status, requestedAt, requestedBy, completedAt, expiresAt, parts: [{ number, sizeBytes }], summary, error }] }` | an owner, past MFA |
| `GET /api/v1/data-exports/{id}/parts/{n}` | 302 to a 5-minute signed link to part n, saved as `makerzone-<business>-<date>[-part-n-of-m].zip`; audited                        | an owner, past MFA |
| `GET /api/internal/data-exports/run`      | the job (below); `CRON_SECRET`, every 5 minutes                                                                                   | the scheduler      |

- **What is in it:**
  - `README.txt`, `business.json`, and `team.csv` / `team.json` (names, emails, roles).
  - `csv/<table>.csv` and `json/<table>.json` for every exported table, in key order. Big tables continue in `<table>-2.csv` and so on (50,000 rows or about 16 MB a file).
  - The uploaded files under `files/<id>-<name>` (`csv/files.csv` says what each is for), and the business's support attachments under `support/`.
  - `manifest.json`: the rows in each table, the files (and any whose stored copy is missing), and what is left out and why.
  - CSV cells starting with `=`, `+`, `-` or `@` get a leading `'`, as in other exports; the JSON files have the exact values.
- **Left out on purpose:** one-time codes, tokens and sign-in sessions, idempotency keys, the message queue and delivery logs, each member's own inbox and preferences, internal counters and daily totals (worked out from other tables), MakerZone's plan internals, and the business's online payment keys. Support's internal notes and assignments are left out, as the business never sees them.
- **Every table is decided on:** `app_private.data_export_tables` lists each table with a `tenant_id`: exported or not, the columns left out, and a row filter. pgTAP 098 fails when a new table isn't listed, a listed column doesn't exist, or an exported table has no primary key. **Add new tables there.**
- **The job:** each run deletes the files of exports past their 7 days (and of failed ones), then claims waiting exports one by one. It writes parts of up to 45 MB to the private `data-exports` bucket (no policies: only the service role reaches it), saving where it got to with each part. After about 200 seconds it uploads the part it was writing and hands over; the next run carries on in a new part, so an export of any size finishes over several runs. A run that fails is tried again from the last saved part, 2 minutes later; after 3 failed runs in a row, or a day of work, the export has failed. Asking for an export starts a 40-second run straight away, so a small business's export is ready in moments.
- **Who:** active owners of an active business, past their authenticator (`app_private.require_owner`), also while the subscription is lapsed or read-only: the data is theirs. Other members see that only owners can export. Asking, each download, finishing and failing are audited (`data.export_requested`, `data.export_downloaded`, `data.export_ready`, `data.export_failed`). The owner who asked is told by email and in the app (`data_export.ready` / `data_export.failed`).
- **Tests:** pgTAP `098_data_export`; `tests/integration/data-export.test.ts` (a whole export, downloaded and unzipped); unit tests for the job, the archive and the ZIP adapter; `tests/e2e/data-exports.spec.ts`.

## Account deletion (Task 12.7)

A business's owner can delete the business and its data: **Settings → Your data** (`/settings/data`) → **Delete this business** (§8.N, the right to erasure). The owner types the business's web address name to confirm. The deletion happens 30 days later, and until then any owner (or Super Admin) can cancel it. Code: `src/modules/privacy` (`deletion.ts`, `services/deletion.ts`, `services/deletion-job.ts`); migration `20270118090000`.

| Endpoint                                          | Does                                                                                                                                             | Who                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| `GET /api/v1/account-deletion`                    | `{ confirmWith, graceDays, deletion }`: the latest deletion, and the name to type                                                                | an owner, past MFA        |
| `POST /api/v1/account-deletion`                   | `{ confirm, reason? }` → 201 the deletion, 30 days ahead. 422 `VALIDATION_FAILED` when `confirm` isn't the name, 409 `CONFLICT` when one is open | an owner, past MFA        |
| `DELETE /api/v1/account-deletion`                 | cancels it, until it starts (404 when there is none, 409 once it has started)                                                                    | an owner, past MFA        |
| `GET /api/v1/admin/tenants/{id}/deletion`         | `{ deletion, history }`: the stage, attempts, last error, counts, and the deletion audit                                                         | platform admins, with MFA |
| `POST /api/v1/admin/tenants/{id}/deletion/cancel` | `{ reason }` (3–500 characters): cancels it for the owners                                                                                       | Super Admins, with MFA    |
| `GET /api/internal/account-deletions/run`         | the job (below); `CRON_SECRET`, every hour                                                                                                       | the scheduler             |

- **Asking:** the plan stops renewing (best effort; the job checks again), and every active owner is told by email and in the app (`account_deletion.scheduled`). They are reminded 3 days before (`account_deletion.reminder`) and told when it is cancelled (`account_deletion.cancelled`). A cancelled deletion doesn't renew the plan again: the owner chooses it again.
- **The job, on the day:**
  1. If the plan is billed by a provider and still renews, it asks the provider to stop. It waits for up to a day, then goes on (and records `subscription_not_stopped`).
  2. It closes the business and its subscription, detaches custom domains, and stops any export.
  3. It removes the business's files from Storage (`tenant-files`, `data-exports`), 100 at a time.
  4. It deletes the business's rows, 2,000 at a time, children before parents (worked out from the foreign keys), including its audit log, sign-in events and feature flag rules.
  5. It renames the business "Deleted business" (`deleted-<hash>` web address), and emails the owners a goodbye.
  - Each run works for about 200 seconds and saves where it got to; the next run carries on. A failed step is tried again 15 minutes later.
- **Kept for 8 years** (tax and accounting law): invoices and their lines, payments, the business's branches (the invoices' addresses), MakerZone's own subscription records, and custom domains until they are detached. Customers are removed from them: no customer link, notes or phone and email. The buyer's name and address stay only on B2B invoices (with a GSTIN) and invoices of ₹50,000 or more, as GST rules need them. After 8 years, `purge_account_deletions()` deletes them too.
- **The deletion audit** (`audit.deletion_audit`) is append-only and kept: who asked and cancelled, each step, and how many rows of each table were deleted and kept. Super Admin shows it on the business's page.
- **Only for the job:** the triggers that stop deleting audit rows and system roles let a delete through only while `app.erasing_tenant` names that business. Anyone can set that setting, so they also refuse signed-in users (`anon`, `authenticated`): only the job's functions, granted to the service role, pass.
- **Not deleted:** the owners' and team's own MakerZone sign-ins (they may belong to other businesses).
- **Tests:** pgTAP `099_account_deletion`; `tests/integration/account-deletion.test.ts` (asking, cancelling and a whole deletion); unit tests for the job and the services; `tests/e2e/account-deletion.spec.ts`.

## Privacy policy, terms and consent (Task 12.8)

MakerZone's Terms of Service and Privacy Policy, what each user accepted, and the consent record of each business's customers (§26.2, India's DPDP Act 2023). Code: `src/modules/privacy` (`legal.ts`, `consent.ts`, `services/legal.ts`, `services/consent.ts`); pages `src/app/legal`, `src/app/sites/[slug]/privacy` and `src/app/sites/[slug]/unsubscribe/[token]`; migration `20270119090000`.

| Endpoint                               | Does                                                                                                                                          | Who                               |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `/legal/terms`, `/legal/privacy`       | the documents, with their version and the grievance contact (Super Admin → Settings)                                                          | anyone, on every platform host    |
| `<business site>/privacy`              | the business's privacy notice for its customers, written from what it uses (offers, feedback)                                                 | anyone                            |
| `<business site>/unsubscribe/<token>`  | the customer's choices: offers and greetings, and each channel the business uses. Opening it changes nothing                                  | the customer, with the link       |
| `GET /api/public/consent/{token}`      | `{ data: { businessName, customerName, marketing, channels } }`; 404 for another business's or an expired link                                | the business's own host           |
| `PUT /api/public/consent/{token}`      | `{ marketing?, email?, sms?, whatsapp? }` → `{ data }`; 422 for a channel the business doesn't use or can't reach them on; 429 `RATE_LIMITED` | the business's own host           |
| `POST /api/public/unsubscribe/{token}` | the email's one-click unsubscribe (RFC 8058): withdraws marketing consent, 200. `GET` sends a visit to the page (303)                         | mail apps, on the business's host |
| `GET /api/v1/customers/{id}/consent`   | `{ marketing: { granted, source, since }, events }`: the customer's consent record, newest first (latest 100)                                 | `core.customer.view`              |

- **Accepting the documents:** sign-up needs the box ticked; the versions accepted travel in the sign-up's metadata and `handle_new_user()` records them in `legal_acceptances` (source `signup`). Anyone who hasn't accepted the current versions (a new version, or an account made another way, e.g. an invitation) sees a banner in the workspace until they press **Accept** (`accept_legal_documents`, source `prompt`). It doesn't block the workspace. The versions are dates: `LEGAL_DOCUMENTS` in `src/modules/privacy/legal.ts` and `platform.legal_documents`.
- **A new version:** change the page's text, its `version` in `legal.ts` and add the row to `platform.legal_documents` in a migration. Everyone is asked again.
- **Customers' consent record** (`customer_consent_events`, append-only): every change to marketing consent (`customers.marketing_consent`) or to a channel (`notification_preferences`), with how it was given or withdrawn (`staff`, `import`, `booking`, `portal`, `link`, `reply`) and who recorded it. Shown on the customer's page and included in the data export. `customers.marketing_consent_source` says how the current consent was given (blank for consent recorded before 12.8).
- **Unsubscribe links:** birthday, anniversary and re-visit messages (the marketing ones) get a link of their own (`customer_consent_links`: only the token's hash is stored; it lasts 400 days). Emails end with "Unsubscribe or choose what you get" and carry `List-Unsubscribe` and `List-Unsubscribe-Post`, so mail apps show their own unsubscribe button. SMS and WhatsApp templates can use `{{unsubscribe_url}}`. Withdrawing marketing consent cancels the customer's queued marketing messages at once.
- **Online booking:** an optional, unticked "Send me offers and birthday greetings" box records consent from the booking (source `booking`), and the form links to the business's privacy notice.
- **The business's privacy notice** names it as the data fiduciary, MakerZone as its processor (linking to MakerZone's policy, also on white-label sites), what is kept and why, and how to use the customer's rights. Businesses can't write their own yet.
- **Before production:** have a lawyer review both documents (the pages say they are drafts), and set **Super Admin → Settings → Privacy Policy: grievance officer / grievance email** (without the email, the support email is shown).
- **Not done:** SMS STOP replies (WhatsApp STOP works, [Task 10.4](#delivery-reports-task-104)); preference toggles in the customer portal (the link's page is the preference centre); a business's own privacy policy text or URL.
- **Tests:** pgTAP `100_privacy_consent`; `tests/integration/consent.test.ts`; unit tests for the services, routes, the dispatcher's footer and headers, the banner, the consent form and the consent record; `tests/e2e/legal.spec.ts`.

## Security

[docs/security-checklist.md](docs/security-checklist.md) goes through every control in requirements §26.1. For each, it gives the status and the evidence. It ends with a **Before production** list of settings to make in the Supabase, Vercel and GitHub dashboards. Review it before each production release.

In the code:

- **Headers** (`src/lib/http/security-headers.ts`, set in `next.config.ts`):
  - Pages get a Content-Security-Policy, `X-Frame-Options: DENY` and COOP.
  - Every response gets `nosniff`, a referrer policy and a permissions policy, plus HSTS on Vercel.
  - The CSP allows inline scripts, because nonces would turn off Partial Prerendering. It does not allow eval, so Zod's JIT is off in the browser (`src/lib/zod-jitless.ts`).
- **CSRF:** `route()` refuses POST, PUT, PATCH and DELETE from another origin with `403 FORBIDDEN` (`src/lib/http/cross-site.ts`). `parseJson` accepts only `application/json`.
- **Session cookies** are Secure on Vercel (`src/lib/supabase/cookies.ts`).
- **Service-role client:** `@/lib/supabase/admin` can't be imported in `src/app`, `src/components` or `src/hooks`. A lint rule enforces this.
- **Dependencies:**
  - CI runs `pnpm audit --prod --audit-level high`.
  - Dependabot opens weekly update PRs (`.github/dependabot.yml`).
  - Overrides for vulnerable transitive packages live in `pnpm-workspace.yaml`.

## Backups

[docs/runbooks/backup-restore.md](docs/runbooks/backup-restore.md) covers:

- the targets: RPO ≤ 5 minutes with PITR, RTO ≤ 4 hours
- what is backed up, and what isn't (the files in Storage)
- which restore to choose, step by step
- the quarterly drill and its log
- what must be in place before backups can be claimed

There is no production project yet, so **production backups are not in place**.

- **Scripts** (`scripts/backup/`), used by the drills and for a manual backup before a risky change:
  - `backup.sh <dir> <db-url>` dumps roles, schema, data and the migration history. It adds what the CLI's dump leaves out: our `storage.objects` policies, the sign-up trigger on `auth.users`, and the default privileges. It ends with a fingerprint
  - `restore.sh <dir> <db-url>` restores into a new, empty project in one transaction (it refuses a database that has our tables), then compares the result with the fingerprint
- **CI drill:** on every PR, after the critical journey, CI backs up the database, restores it into an empty stack, compares the two, and keeps using the copy (see [Testing](#testing)).
- **Quarterly drill:** the **Restore drill** workflow (`.github/workflows/restore-drill.yml`), run by hand. It backs up a real project and restores it into a scratch one. It needs the `restore-drill` environment's secrets, and the backup never leaves the runner.

## CI, deployment & monitoring

**CI** (`.github/workflows/ci.yml`) runs on every PR and every push to `main`. The first job runs these checks:

1. install
2. audit production dependencies (fails on high or critical)
3. format check
4. lint
5. typecheck
6. platform catalogue check
7. unit and component tests
8. build
9. Playwright E2E against the build

It uses placeholder env values and needs no secrets. Three more jobs start a local Supabase:

- migrations, pgTAP and generated types
- the API isolation tests
- the E2E critical flows, against a build pointed at the stack (see [Testing](#testing)), then the restore drill (see [Backups](#backups))

**Deployment** ([docs/runbooks/deploy.md](docs/runbooks/deploy.md): environments, the decisions before the first release, releasing, rolling back). Functions run in Mumbai (`bom1`, `vercel.json`).

- **Previews:** Vercel's Git integration gives every PR a Preview deployment.
- **Today:** every merge to `main` also deploys Vercel **Production**. That project uses the dev database, so it is a demo with synthetic data only. There is no production project yet.
- **Release** workflow (`.github/workflows/release.yml`, run by hand on `main`):
  1. CI passed and the Vercel settings are complete
  2. Vercel builds the release without the domain
  3. checkpoint (restore point and pending migrations)
  4. `supabase db push` to production
  5. `vercel promote`
  6. smoke test (`scripts/deploy/smoke.sh`)

  It needs the `production` environment's secrets. Once it is in use, merges stop deploying production by themselves (`git.deploymentEnabled` in `vercel.json`).

- **Staging** workflow (`.github/workflows/staging.yml`): after each push to `main`, it applies the migrations to the staging database and smoke tests the staging app. It is off until the repository variable `STAGING_ENABLED` is `true`.
- **Rolling back:** Instant Rollback in Vercel. Migrations are backward compatible (expand → migrate → contract), so the previous release runs on the new schema.
- **Secrets:** [docs/runbooks/key-rotation.md](docs/runbooks/key-rotation.md) says how to replace each one.

**Monitoring** ([docs/runbooks/monitoring.md](docs/runbooks/monitoring.md): what is watched, the alert setup, what to do when one fires). No alert reaches anyone until its setup steps are done.

- `GET /api/health` (liveness) returns `{ status: "ok", environment, version, time }` (uncached). It does not touch the database.
- `GET /api/health/ready` (readiness) returns 200 when the database answers within 5 seconds and no notification is 15+ minutes late. Otherwise it returns 503, and the body names the failing check. Point the uptime monitor at this one.
- Sentry reports:
  - every `logger.error` line (5xx from `route()` and `runAction()`, dead notifications, and other failures nobody would otherwise see);
  - errors that reach Next.js via `onRequestError`;
  - browser errors and `global-error.tsx`.
- In production, the notification dispatcher checks in with a Sentry cron monitor, so a stopped schedule raises an alert.
- Sentry stays off until `NEXT_PUBLIC_SENTRY_DSN` is set. It sends no user info, cookies, request bodies or query strings, and has no Session Replay.

**One-time setup** (in the dashboards, not in code):

1. **Vercel:** import the GitHub repo as a new project. The framework and pnpm are detected automatically.
2. **Vercel → Settings → Environment Variables**, for Production and Preview:
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`. Until the staging and production Supabase projects exist, use the dev project's values, and use only synthetic data.
   - Optional: `LOG_LEVEL`.
3. **Sentry:** create a Next.js project. Then in Vercel set:
   - `NEXT_PUBLIC_SENTRY_DSN`
   - `SENTRY_AUTH_TOKEN` (an org auth token with source-map upload rights), `SENTRY_ORG`, `SENTRY_PROJECT`. These are build-time only.
4. **Resend:** verify your sending domain, create an API key, and set `RESEND_API_KEY` and `EMAIL_FROM` in Vercel.
5. **Alerts:** Sentry alert rules, the uptime monitor, the notification schedule and a Vercel budget. The [monitoring runbook](docs/runbooks/monitoring.md#setup) has the steps.
6. Keep **"Automatically expose System Environment Variables"** on (the default). That supplies `NEXT_PUBLIC_VERCEL_ENV` and the commit SHA.
7. **Branch protection** (require the CI check before merging) needs GitHub Pro or a public repository. Until then, check that CI is green before merging.

**Launch and operations** (Phase 12B):

- [docs/runbooks/launch-checklist.md](docs/runbooks/launch-checklist.md): the go/no-go list for the commercial launch. It covers what is built and tested, and the pentest, legal and CA reviews, production set-up, content, people, launch day and sign-offs.
- [docs/runbooks/operations.md](docs/runbooks/operations.md): running it afterwards. Contacts, routine checks, incident severity and steps, the breach process, playbooks and support tasks.

## Conventions

- Branch from `main`; open a PR; CI must be green before you merge (not yet enforced by GitHub, see above).
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `chore:`, `docs:` …), checked by the `commit-msg` hook.
- Business logic lives in `src/modules/*` only (see §28 of the requirements doc).
- Never commit secrets. Use `.env.local` (git-ignored); `.env.example` lists required variables.
