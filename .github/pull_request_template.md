## What & why

<!-- Phase / task number (e.g. "Phase 1 · Task 1.3") and a short summary -->

## Changes

-

## How to test

1.

## Definition of Done

- [ ] Code complete (no placeholders)
- [ ] Migrations included (if schema changed)
- [ ] Validation + error handling
- [ ] Auth, permission and entitlement checks
- [ ] Tenant isolation maintained (tests where relevant)
- [ ] Tests added and passing in CI
- [ ] No known critical security issue
- [ ] Docs updated (README / ADR / API / schema / RLS / checklist)

## Security checklist (tick if touched)

- [ ] New table → RLS enabled + policies + pgTAP isolation test
- [ ] Service-role key used → explicit `tenant_id` filter + test
- [ ] New public endpoint → rate limit + whitelisted fields only
