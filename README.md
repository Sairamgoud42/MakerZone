# MakerZone

Multi-tenant business management SaaS (appointments, CRM, billing, reports; inventory and e-commerce later).
Modular monolith: Next.js (App Router, TypeScript) + Supabase (Postgres + RLS, Auth, Storage).

Full requirements and architecture: [docs/requirements/SaaS_Requirements_and_Implementation_Plan.md](docs/requirements/SaaS_Requirements_and_Implementation_Plan.md)

## Prerequisites

| Tool | Version |
|---|---|
| Node.js | 24 (see `.nvmrc`) |
| pnpm | 10 |
| Supabase account | a cloud **dev** project for local development (from Task 1.4). Docker is **not** needed on your machine |

## Getting started

```bash
pnpm install
pnpm dev          # http://localhost:3000
```

## Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` | Start the dev server |
| `pnpm build` | Production build |
| `pnpm start` | Run the production build |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript check (no emit) |

## Database (Supabase)

No Docker needed: local development uses a cloud Supabase **dev** project (`MakerZone`, ref `slfqgvoqxuamdtxnteye`, Mumbai). The CLI is a dev dependency, so always run it through `pnpm`.

**One-time setup**

```bash
pnpm supabase login      # opens the browser
pnpm db:link             # links the MakerZone dev project
```

Then copy `.env.example` to `.env.local` (git-ignored) and fill it in from *Project Settings → API Keys* in the dashboard.

## Environment variables

All variables are listed in [`.env.example`](.env.example) and validated with Zod in [`src/lib/env/schema.ts`](src/lib/env/schema.ts). `pnpm dev` and `pnpm build` stop with a list of every missing or malformed value, and they also stop if a `NEXT_PUBLIC_` name looks like a secret.

| Import | Use for | Where |
|---|---|---|
| `publicEnv` from `@/lib/env/public` | `NEXT_PUBLIC_*` values (inlined into the browser bundle) | anywhere |
| `serverEnv` from `@/lib/env/server` | secrets | server code only (`server-only`: importing it in a Client Component fails the build) |

ESLint blocks direct `process.env` reads in `src/` outside `src/lib/env/`. To add a variable: add it to the schema, map it in `public.ts` or `server.ts`, document it in `.env.example`, and set it in Vercel/GitHub for each environment.

| Command | Purpose |
|---|---|
| `pnpm db:new <name>` | New empty migration in `supabase/migrations/` |
| `pnpm db:push:dry` | Show which migrations would be applied to the linked project |
| `pnpm db:push` | Apply pending migrations to the linked project |
| `pnpm db:types` | Regenerate `src/types/database.ts` from the linked project |

Rules: every schema change (tables, RLS policies, functions) is a migration file. Never change the schema by hand in the dashboard. The secret key is server-only.

## UI & theming

- **Components:** [shadcn/ui](https://ui.shadcn.com) on Radix (style `radix-nova`), generated into `src/components/ui/`. Add more with `pnpm dlx shadcn@latest add <name>`. Treat them as our own code.
- **Colours:** use the semantic Tailwind tokens (`bg-background`, `text-muted-foreground`, `bg-primary` …), never raw colours like `bg-zinc-900`, so light/dark and tenant branding work everywhere. Tokens live in `src/app/globals.css`.
- **Dark mode:** `next-themes` (light / dark / system) via `ThemeProvider` in the root layout; `ThemeToggle` switches it.
- **Tenant branding:** `--primary` follows `--brand`. Wrap tenant-facing UI in `style={brandStyle(branding.primaryColour)}` (`src/lib/theme/brand.ts`). It validates the hex colour and picks readable text; invalid values fall back to the platform default.
- **Toasts:** `import { toast } from "sonner"` (the `<Toaster />` is already in the root layout).

## Conventions

- Branch from `main`; open a PR; CI must be green to merge.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `chore:`, `docs:` …).
- Business logic lives in `src/modules/*` only (see §28 of the requirements doc).
- Never commit secrets. Use `.env.local` (git-ignored); `.env.example` lists required variables.
