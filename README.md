# BusinessFlow

Multi-tenant business management SaaS (appointments, CRM, billing, reports; inventory and e-commerce later).
Modular monolith: Next.js (App Router, TypeScript) + Supabase (Postgres + RLS, Auth, Storage).

Full requirements and architecture: [docs/requirements/SaaS_Requirements_and_Implementation_Plan.md](docs/requirements/SaaS_Requirements_and_Implementation_Plan.md)

## Prerequisites

| Tool | Version |
|---|---|
| Node.js | 24 (see `.nvmrc`) |
| pnpm | 10 |
| Docker Desktop (WSL2) | for local Supabase (from Task 1.4) |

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

## Conventions

- Branch from `main`; open a PR; CI must be green to merge.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `chore:`, `docs:` …).
- Business logic lives in `src/modules/*` only (see §28 of the requirements doc).
- Never commit secrets. Use `.env.local` (git-ignored); `.env.example` lists required variables.
