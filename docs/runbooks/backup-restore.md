# Backup and restore

How MakerZone's data is backed up, how to get it back, and how restores are tested (requirements §8.N, NFR-12, risk R9).

**Status (2026-12-10):** the restore procedure is tested on every pull request, against a local stack (see [The CI drill](#the-ci-drill)). There is no production project yet, so **production backups are not in place and must not be claimed** (§8.N) until every step under [Before claiming backups](#before-claiming-backups) is done.

## Targets

|                             | Target                                             | How                                                                                      |
| --------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| RPO (data that can be lost) | ≤ 5 minutes                                        | PITR. Supabase backs up the WAL every two minutes, so the worst case is about 2 minutes. |
| RTO (time to be back up)    | ≤ 4 hours                                          | An in-place PITR restore, or a restore into a new project. The drill measures this.      |
| Restore tested              | Every PR (CI drill) and every quarter (real drill) | [The CI drill](#the-ci-drill), [Quarterly drill](#quarterly-drill)                       |

## What is backed up

| What                    | Production                                                                                           | Staging                          | How long it is kept                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------- |
| Database: point in time | **PITR add-on** (Pro plan or above, any compute size)                                                | None                             | 7 days (the cheapest option; 14 or 28 also offered)                       |
| Database: daily         | Replaced by PITR. Supabase stops daily backups once PITR is on                                       | Daily backups (Pro: last 7 days) | 7 days                                                                    |
| Database: logical dump  | `scripts/backup/backup.sh` before risky changes (the "backup checkpoint" in §21.2 step 10)           | When needed                      | Delete after the change is safe, at most 30 days. Encrypted, never in git |
| Files (Storage objects) | **Not backed up yet.** Supabase's database backups hold only file metadata, not the files themselves |                                  | See [Files](#files-storage-objects)                                       |

Things no backup brings back:

- Files deleted after the backup was taken.
- Passwords of custom database roles. We have none; Supabase's own roles are unaffected.
- A deleted project: deleting a Supabase project also deletes its backups. Only the owner should have the Owner role in the Supabase organisation; give everyone else the Developer role.

## Choosing a restore

| What happened                                                     | Do this                                                                                                                                      |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone deleted or broke data (a bad import, a wrong bulk change) | [Recover rows from a copy](#recover-rows-from-a-copy). Don't rewind the whole database: the other businesses' work since then would be lost. |
| The database is corrupted, or a bad migration damaged many tables | [PITR in place](#pitr-in-place), to just before the damage.                                                                                  |
| The project or region is gone, or you are moving the database     | [Restore a logical dump into a new project](#restore-a-logical-dump-into-a-new-project).                                                     |

Whatever you choose:

1. Write down the time of the incident (UTC) and what you see.
2. Turn on maintenance mode if writes would make things worse. Until there is a maintenance switch, pause the Vercel deployment or put up a holding page.
3. Afterwards, do the [checks after any restore](#checks-after-any-restore). Under the DPDP Act, also decide whether this is a personal-data breach (see the breach-response runbook, when written).

### Recover rows from a copy

1. **Make a copy, not touching production:** Supabase Dashboard → Database → Backups → **Restore to a new project**.
   - Pick a time just before the damage.
   - This needs a paid plan with physical backups. The copy stays in the same region and costs extra while it exists.
   - Cron-like extensions start running in the copy at once. We use none today.
2. **Find the rows** in the copy with SQL. Always filter by `tenant_id`.
3. **Write them back into production** with a reviewed SQL script.
   - Insert what is missing; don't truncate or overwrite whole tables.
   - Run it in one transaction, and keep the script in the incident notes.
   - Writes through our functions are audited. Raw SQL is not, so record it in `audit.logs` by hand (actor: the person running it, reason: the incident).
4. **Delete the copy** when done. It holds real customer data.

### PITR in place

Dashboard → Database → Backups → Point in time → choose the moment → Restore.

- The project is **down while it restores**. Downtime grows with the database's size.
- Everything after that moment is lost, for every business. Prefer [Recover rows from a copy](#recover-rows-from-a-copy) unless the damage is broad.
- Before restoring, drop any logical replication subscriptions or slots, and create them again afterwards. We have none today.

### Restore a logical dump into a new project

Use this when the project is gone, or for the quarterly drill. The same scripts run in the CI drill on every PR.

1. **Make a backup**, if you don't have a recent one:

   ```bash
   bash scripts/backup/backup.sh ./backup "<source db url>"
   ```

   It follows Supabase's "Backup and restore using the CLI" guide, and writes:
   - `roles.sql`, `schema.sql` and `data.sql`. The data leaves out Supabase's vector-bucket tables, as the guide does.
   - `history-schema.sql` and `history-data.sql`: the migration history, which the main dumps leave out.
   - `supabase-schemas.sql`: what our migrations add to Supabase's own `auth` and `storage` schemas, which the CLI's schema dump skips. That is our policies on `storage.objects`, which keep each business's files apart, and the `on_auth_user_created` trigger, which sets up each new sign-up.
   - `extensions.sql` and `default-privileges.sql`: see the note below.
   - `fingerprint.txt`: what the restore is compared with.

   It also comments out the lines the guide says a new project refuses (`OWNER TO "supabase_admin"`, and the `cli_login_postgres` grant).

   Running it needs Docker and psql 17. On a machine without them, use the **Restore drill** workflow (Actions tab), which does the same on a GitHub runner.

   **Why the default privileges matter.**
   - A new Supabase project gives `anon`, `authenticated` and `service_role` every privilege on each new table and function in `public`. Our first migrations take that away: `anon` gets nothing, and no function is callable until a migration grants it.
   - The dump's GRANT lines assume objects start with no grants. Restored into a new project as-is, every table would be open to `anon`, and every function callable by it. The first CI drill showed exactly that.
   - So `restore.sh` does it in this order:
     1. creates the extensions under the new project's own defaults, as our first migration did
     2. replaces the new project's default privileges with the source's
     3. only then loads the schema

2. **Create a new Supabase project** in the right region (Mumbai for production). Don't run the migrations: the backup brings the schema.

3. **Restore and compare:**

   ```bash
   bash scripts/backup/restore.sh ./backup "<new project db url>"
   ```

   - It runs in one transaction, so it restores everything or nothing.
   - It refuses a database that already has MakerZone tables, so it can't overwrite a live one.
   - Then it compares the new database with `fingerprint.txt`: rows per table, tables and row-level security, policies, functions and who may call them, triggers, indexes, constraints, grants, default privileges, sequences, and extensions with how many of their functions signed-in users can call.
   - Add `--allow-row-changes` when the source was in use during the backup. Then only the structure must match.

4. **Set up the new project** like the old one. A restore doesn't carry these over:
   - Auth settings: URL configuration, email templates, SMTP, MFA, password policy (see `docs/security-checklist.md`, Before production)
   - API keys
   - the Storage buckets' files (see [Files](#files-storage-objects))
   - add-ons such as PITR

5. **Point the app at it:** in Vercel, update `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY`, then redeploy. The `NEXT_PUBLIC_` values are built into the app, so a redeploy is needed.

6. **Link the CLI** to the new project (`pnpm db:link` with the new ref). Run `pnpm supabase migration list --remote`: the backup brings the migration history, so it should show every migration as applied.

### Checks after any restore

- [ ] An owner can sign in, and a member with MFA can complete it.
- [ ] The latest invoices and payments from before the restore point are there.
- [ ] Billing a new appointment gives the **next** invoice number: gap-free numbering must carry on.
- [ ] The dashboard and reports show the same totals as before the incident, up to the restore point.
- [ ] Files open (logos, attachments), or the ones that can't are listed.
- [ ] `pnpm supabase migration list --remote` shows no missing migrations.
- [ ] Sentry is quiet and `/api/health/ready` answers 200 ([monitoring runbook](monitoring.md#health-endpoints)).
- [ ] The incident notes record: what happened, the restore point, the data lost (if any), how long it took (the RTO actually achieved), and the follow-ups.

## Files (Storage objects)

Supabase's database backups don't include the files in Storage, only their metadata. A restored database can point at files that no longer exist.

**Not in place yet. A decision for the project owner:**

- where a copy of the buckets goes (another provider's bucket, for example Cloudflare R2 or AWS S3 in India)
- how often (§8.N asks for a scheduled copy job; daily is enough for logos and attachments)
- how long copies are kept

Once that is decided, a scheduled GitHub Actions job copies new and changed objects in `tenant-files` and `user-files`, using the S3-compatible API Supabase Storage offers.

## The CI drill

The CI job "E2E critical flows and restore drill" (`.github/workflows/ci.yml`) runs on every pull request:

1. It runs the critical journey (`tests/flows/business-day.spec.ts`): a real sign-up, a business, a customer, an appointment, an invoice and a payment, all made through the app.
2. `backup.sh` backs that database up.
3. It stops the stack and starts an **empty** one: the same Supabase services with no migrations, standing in for a new project.
4. `restore.sh` restores the backup and compares it with the source's fingerprint. Any difference fails the build.
5. `tests/flows/after-restore.spec.ts` runs against the restored copy:
   - `/api/health/ready` answers 200: the database and the notification queue are fine
   - the owner signs in with the password set before the backup
   - the sale is in the reports
   - a new appointment is billed, and its invoice takes the **next** number
   - the reports count the new invoice, so the summary triggers work again

What it proves: the scripts work, the backup holds everything a restore needs (auth users, our storage policies, the sign-up trigger, the grants and the migration history included), and the app runs on the copy.

What it doesn't prove:

- that Supabase's own backups or PITR exist and work
- that files are backed up
- how long a production-sized restore takes

The quarterly drill covers those.

## Quarterly drill

Every quarter, and after any big change to the schema or to backups:

1. **Restore production into a new project**, for one of these:
   - a PITR or daily-backup restore (Dashboard → Backups → Restore to a new project). This tests Supabase's backups.
   - the **Restore drill** workflow (Actions → Restore drill → Run workflow). It backs up the source with `backup.sh` and restores it into the scratch project with `restore.sh`. This tests our logical backup path. It needs the `restore-drill` environment's two secrets: the source's and the scratch project's database URLs (session pooler). Add required reviewers to that environment so only the owner can run it.
2. **Point a Vercel preview deployment at the copy** and do the [checks after any restore](#checks-after-any-restore).
3. **Time it.** From the start of the restore to "checks done" is the RTO actually achieved. Compare it with the 4-hour target.
4. **Delete the copy** (or empty the scratch project). It holds real customer data.
5. **Log it below.**

### Drill log

| Date | Source | Method | Took (RTO) | Result | Notes                                                     |
| ---- | ------ | ------ | ---------- | ------ | --------------------------------------------------------- |
|      |        |        |            |        | No production project yet; the CI drill runs on every PR. |

## Before claiming backups

All of these, then one quarterly drill logged above:

1. **Supabase production project on the Pro plan, with the PITR add-on** (7 days to start).
2. **Staging** on a plan with daily backups, or a weekly logical dump while it holds only synthetic data.
3. **A scratch project** for drills, and the `restore-drill` environment in GitHub with its two secrets and required reviewers.
4. **The Storage copy job:** its destination decided, the job running, and one file restored from the copy.
5. **Only the owner can delete projects:** the Owner role in the Supabase organisation for the owner alone, Developer for everyone else.
6. **The first drill** done and logged, with the RTO measured.
