/**
 * The data export job (Task 12.6). GET /api/internal/data-exports/run runs it
 * every 5 minutes; asking for an export also starts it straight away.
 *
 * An export is written as ZIP parts of up to 45 MB to the private
 * data-exports bucket (export-archive.ts says what goes in them):
 *
 *   start   README, the business, the team
 *   data    each exported table in key order, 50,000 rows (or 16 MB) a file
 *   files   the uploaded files and support attachments, one by one
 *   finish  the manifest; the export is ready for 7 days and the owner told
 *
 * A run works for a few minutes, then hands over: it uploads the part it was
 * writing and saves where it got to, and the next run carries on in a new
 * part. A run that fails is tried again from the last part saved (3 times).
 * Each run first deletes the files of exports past their 7 days.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  DATA_EXPORT_BUCKET,
  downloadObject,
  removeObjects,
  uploadObject,
} from "@/services/storage";
import { isCompressedType, ZipWriter } from "@/services/zip";
import type { Database, Json } from "@/types/database";

import { DATA_EXPORT_DAYS } from "../exports";
import {
  fileEntryName,
  readmeText,
  tableCsv,
  tableEntryName,
  tableJson,
  teamCsv,
  utf8,
  type Row,
} from "./export-archive";

export interface ExportJobDeps {
  /** The service role. */
  client: SupabaseClient<Database>;
  /** A stored file, or null when it is missing. */
  download(bucket: string, path: string): Promise<Uint8Array | null>;
  /** Writes a ZIP part to the data-exports bucket. */
  upload(path: string, bytes: Uint8Array): Promise<void>;
  /** Deletes ZIP parts from the data-exports bucket. */
  remove(paths: string[]): Promise<void>;
  /** Milliseconds, as Date.now(). */
  now(): number;
}

export const EXPORT_LIMITS = {
  /** A part is cut before it would pass this (the bucket allows 50 MB). */
  partBytes: 45 * 1024 * 1024,
  partFiles: 10_000,
  /** Rows in one CSV / JSON file … */
  chunkRows: 50_000,
  /** … or about this much JSON. */
  chunkBytes: 16 * 1024 * 1024,
  /** Rows read at a time (the database's limit). */
  pageRows: 1000,
  filePage: 100,
};
export type ExportLimits = typeof EXPORT_LIMITS;

/** The cron run works this long, then hands over (the route allows 300 s). */
export const RUN_BUDGET_MS = 200_000;
/** The run started on request (the route allows 60 s). */
export const KICK_BUDGET_MS = 40_000;
/** Longer than any run, so a live run keeps its export. */
const LOCK_SECONDS = 600;
const FAILED_MESSAGE =
  "The export could not be finished. Ask for a new one, and contact support if it fails again.";

export interface DataExportRun {
  /** Ready to download. */
  finished: number;
  /** Handed over to the next run. */
  continuing: number;
  /** Failed this time; tried again. */
  retrying: number;
  failed: number;
  /** Old exports whose files were deleted. */
  expired: number;
}

// ── What the database returns ─────────────────────────────────────────────
const partSchema = z.object({ path: z.string(), size_bytes: z.number() });
type Part = z.infer<typeof partSchema>;

const claimedSchema = z
  .object({
    id: z.string(),
    tenant_id: z.string(),
    requested_at: z.string(),
    attempts: z.number(),
    progress: z.unknown(),
    parts: z.array(partSchema),
  })
  .nullable();
type Claimed = NonNullable<z.infer<typeof claimedSchema>>;

const planSchema = z.object({
  tenant_id: z.string(),
  requested_at: z.string(),
  business: z.record(z.string(), z.unknown()),
  team: z.array(
    z.object({
      user_id: z.string(),
      name: z.string().nullable(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      status: z.string(),
      is_owner: z.boolean(),
      all_branches: z.boolean(),
      joined_at: z.string().nullable(),
      roles: z.array(z.string()),
    }),
  ),
  tables: z.array(
    z.object({
      name: z.string(),
      rows: z.number(),
      note: z.string(),
      columns: z.array(z.string()),
    }),
  ),
  left_out: z.array(z.object({ name: z.string(), note: z.string() })),
});
type Plan = z.infer<typeof planSchema>;

const pageSchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())),
  after: z.record(z.string(), z.unknown()).nullable(),
});

const filesSchema = z.array(
  z.object({
    id: z.string(),
    created_at: z.string(),
    source: z.enum(["file", "support"]),
    bucket: z.string(),
    path: z.string(),
    name: z.string().nullable(),
    mime: z.string(),
  }),
);

const expiredSchema = z.array(z.object({ id: z.string(), paths: z.array(z.string()) }));

/** Where an export got to; saved with each part. */
const progressSchema = z.object({
  stage: z.enum(["start", "data", "files", "finish"]).catch("start"),
  /** The table being written (null: none left). */
  table: z.string().nullable().catch(null),
  /** Its next rows come after this key (null: from its first row). */
  after: z.record(z.string(), z.unknown()).nullable().catch(null),
  /** The number of its next file (customers-2.csv). */
  chunk: z.number().int().min(1).catch(1),
  /** The next files come after this one. */
  file_after: z.object({ created_at: z.string(), id: z.string() }).nullable().catch(null),
  /** Rows written per table. */
  rows: z.record(z.string(), z.number()).catch({}),
  files: z.number().catch(0),
  missing_count: z.number().catch(0),
  /** The first 100 files not found. */
  missing: z.array(z.string()).catch([]),
});
type Progress = z.infer<typeof progressSchema>;

interface Entry {
  name: string;
  data: Uint8Array;
  compress: boolean;
}

function parse<T>(schema: z.ZodType<T>, data: unknown, fn: string): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success)
    throw new Error(`${fn} returned an unexpected shape: ${parsed.error.message}`);
  return parsed.data;
}

const json = (value: unknown) => value as Json;
const sum = (values: number[]) => values.reduce((total, n) => total + n, 0);

// ── One export ────────────────────────────────────────────────────────────
class ExportBuild {
  private zip: ZipWriter | null = null;
  private progress: Progress;
  private readonly parts: Part[];

  constructor(
    private readonly deps: ExportJobDeps,
    private readonly limits: ExportLimits,
    private readonly request: Claimed,
    private readonly deadline: number,
  ) {
    this.progress = progressSchema.parse(request.progress ?? {});
    this.parts = [...request.parts];
  }

  private overTime(): boolean {
    return this.deps.now() >= this.deadline;
  }

  async run(): Promise<"ready" | "continues"> {
    const plan = await this.plan();
    if (this.progress.stage === "start") {
      await this.add(this.startEntries(plan), {
        ...this.progress,
        stage: plan.tables.length > 0 ? "data" : "files",
        table: plan.tables[0]?.name ?? null,
        after: null,
        chunk: 1,
      });
    }
    if (this.progress.stage === "data" && !(await this.writeTables(plan))) return this.handOver();
    if (this.progress.stage === "files" && !(await this.writeFiles())) return this.handOver();
    await this.finish(plan);
    return "ready";
  }

  private async plan(): Promise<Plan> {
    const { data, error } = await this.deps.client.rpc("data_export_plan", {
      p_id: this.request.id,
    });
    if (error) throw new Error(`data_export_plan: ${error.message}`);
    return parse(planSchema, data, "data_export_plan");
  }

  private startEntries(plan: Plan): Entry[] {
    const businessName = String(plan.business.display_name ?? plan.business.slug ?? "");
    return [
      {
        name: "README.txt",
        data: utf8(
          readmeText({ businessName, requestedAt: plan.requested_at, days: DATA_EXPORT_DAYS }),
        ),
        compress: true,
      },
      {
        name: "business.json",
        data: utf8(`${JSON.stringify(plan.business, null, 2)}\n`),
        compress: true,
      },
      { name: "team.csv", data: utf8(teamCsv(plan.team)), compress: true },
      { name: "team.json", data: utf8(tableJson(plan.team)), compress: true },
    ];
  }

  /** Every table, a file of rows at a time. False when the time is up. */
  private async writeTables(plan: Plan): Promise<boolean> {
    const { tables } = plan;
    const current = this.progress.table;
    let index = current === null ? -1 : tables.findIndex((t) => t.name >= current);
    if (index === -1) index = tables.length;
    // The table it was writing is no longer exported: the next starts afresh.
    if (index < tables.length && tables[index]!.name !== current) {
      this.progress = { ...this.progress, table: tables[index]!.name, after: null, chunk: 1 };
    }

    while (index < tables.length) {
      if (this.overTime()) return false;
      const table = tables[index]!;
      const { rows, after } = await this.readRows(table.name, this.progress.after);
      const { chunk } = this.progress;
      const written = {
        ...this.progress.rows,
        [table.name]: (this.progress.rows[table.name] ?? 0) + rows.length,
      };
      // An empty table still gets its header row; a last, empty page nothing.
      const entries: Entry[] =
        rows.length > 0 || chunk === 1
          ? [
              {
                name: tableEntryName(table.name, chunk, "csv"),
                data: utf8(tableCsv(table.columns, rows)),
                compress: true,
              },
              {
                name: tableEntryName(table.name, chunk, "json"),
                data: utf8(tableJson(rows)),
                compress: true,
              },
            ]
          : [];
      const nextTable = tables[index + 1]?.name ?? null;
      await this.add(
        entries,
        after
          ? { ...this.progress, after, chunk: chunk + 1, rows: written }
          : {
              ...this.progress,
              stage: nextTable ? "data" : "files",
              table: nextTable,
              after: null,
              chunk: 1,
              rows: written,
            },
      );
      if (!after) index += 1;
    }
    if (this.progress.stage === "data") this.progress = { ...this.progress, stage: "files" };
    return true;
  }

  /** Up to a file's worth of rows, from `after`. after: null when the table is done. */
  private async readRows(
    table: string,
    start: Record<string, unknown> | null,
  ): Promise<{ rows: Row[]; after: Record<string, unknown> | null }> {
    const rows: Row[] = [];
    let bytes = 0;
    let after = start;
    do {
      const { data, error } = await this.deps.client.rpc("data_export_rows", {
        p_id: this.request.id,
        p_table: table,
        p_limit: this.limits.pageRows,
        ...(after ? { p_after: json(after) } : {}),
      });
      if (error) throw new Error(`data_export_rows ${table}: ${error.message}`);
      const page = parse(pageSchema, data, "data_export_rows");
      rows.push(...page.rows);
      bytes += JSON.stringify(page.rows).length;
      after = page.after;
    } while (after && rows.length < this.limits.chunkRows && bytes < this.limits.chunkBytes);
    return { rows, after };
  }

  /** The uploaded files, one by one. False when the time is up. */
  private async writeFiles(): Promise<boolean> {
    for (;;) {
      if (this.overTime()) return false;
      const from = this.progress.file_after;
      const { data, error } = await this.deps.client.rpc("data_export_files", {
        p_id: this.request.id,
        p_limit: this.limits.filePage,
        ...(from ? { p_after_created: from.created_at, p_after_id: from.id } : {}),
      });
      if (error) throw new Error(`data_export_files: ${error.message}`);
      const page = parse(filesSchema, data, "data_export_files");
      if (page.length === 0) {
        this.progress = { ...this.progress, stage: "finish" };
        return true;
      }
      for (const file of page) {
        if (this.overTime()) return false;
        const name = fileEntryName(
          file.source === "support" ? "support" : "files",
          file.id,
          file.name,
        );
        const bytes = await this.deps.download(file.bucket, file.path);
        const p = this.progress;
        const fileAfter = { created_at: file.created_at, id: file.id };
        await this.add(
          bytes ? [{ name, data: bytes, compress: !isCompressedType(file.mime) }] : [],
          bytes
            ? { ...p, file_after: fileAfter, files: p.files + 1 }
            : {
                ...p,
                file_after: fileAfter,
                missing_count: p.missing_count + 1,
                missing: p.missing.length < 100 ? [...p.missing, name] : p.missing,
              },
        );
      }
    }
  }

  private async finish(plan: Plan): Promise<void> {
    const p = this.progress;
    // The manifest (small) goes in the last part; it says how many there are.
    await this.makeRoom(1024 * 1024, 1);
    const manifest = {
      format: "makerzone-data-export",
      version: 1,
      business: {
        id: plan.tenant_id,
        slug: plan.business.slug ?? null,
        name: plan.business.display_name ?? null,
      },
      requested_at: plan.requested_at,
      completed_at: new Date(this.deps.now()).toISOString(),
      parts: this.parts.length + 1,
      team: plan.team.length,
      tables: plan.tables.map((t) => ({
        name: t.name,
        rows: p.rows[t.name] ?? 0,
        description: t.note,
        columns: t.columns,
      })),
      files: { included: p.files, missing: p.missing_count, missing_examples: p.missing },
      left_out: plan.left_out.map((t) => ({ name: t.name, why: t.note })),
    };
    this.zip ??= new ZipWriter();
    this.zip.add("manifest.json", utf8(`${JSON.stringify(manifest, null, 2)}\n`));
    await this.closePart();

    const summary = {
      tables: plan.tables.filter((t) => (p.rows[t.name] ?? 0) > 0).length,
      rows: sum(Object.values(p.rows)),
      files: p.files,
      missing_files: p.missing_count,
      bytes: sum(this.parts.map((part) => part.size_bytes)),
    };
    const { error } = await this.deps.client.rpc("complete_data_export", {
      p_id: this.request.id,
      p_parts: json(this.parts),
      p_summary: json(summary),
    });
    if (error) throw new Error(`complete_data_export: ${error.message}`);
  }

  /** Adds files to the part being written (a new one when it is full), then moves on to `next`. */
  private async add(entries: Entry[], next: Progress): Promise<void> {
    await this.makeRoom(sum(entries.map((e) => e.data.length)), entries.length);
    if (entries.length > 0) {
      this.zip ??= new ZipWriter();
      for (const entry of entries)
        this.zip.add(entry.name, entry.data, { compress: entry.compress });
    }
    this.progress = next;
  }

  /** Closes and saves the part being written when `bytes` more might not fit in it. */
  private async makeRoom(bytes: number, files: number): Promise<void> {
    const zip = this.zip;
    if (!zip || zip.files === 0) return;
    if (zip.size + bytes <= this.limits.partBytes && zip.files + files <= this.limits.partFiles)
      return;
    await this.closePart();
    await this.save(LOCK_SECONDS);
  }

  private async closePart(): Promise<void> {
    const zip = this.zip;
    this.zip = null;
    if (!zip || zip.files === 0) return;
    const bytes = zip.finish();
    const path = `${this.request.tenant_id}/${this.request.id}/part-${this.parts.length + 1}.zip`;
    await this.deps.upload(path, bytes);
    this.parts.push({ path, size_bytes: bytes.length });
  }

  private async save(lockSeconds: number): Promise<void> {
    const { error } = await this.deps.client.rpc("save_data_export_progress", {
      p_id: this.request.id,
      p_progress: json(this.progress),
      p_parts: json(this.parts),
      p_lock_seconds: lockSeconds,
    });
    if (error) throw new Error(`save_data_export_progress: ${error.message}`);
  }

  /** Time is up: the next run carries on from here, in a new part. */
  private async handOver(): Promise<"continues"> {
    await this.closePart();
    await this.save(0);
    return "continues";
  }
}

// ── The run ───────────────────────────────────────────────────────────────
function defaultDeps(): ExportJobDeps {
  return {
    client: getSupabaseAdminClient(),
    download: downloadObject,
    upload: (path, bytes) => uploadObject(DATA_EXPORT_BUCKET, path, bytes, "application/zip"),
    remove: (paths) => removeObjects(DATA_EXPORT_BUCKET, paths),
    now: () => Date.now(),
  };
}

async function removeExpired(deps: ExportJobDeps): Promise<number> {
  const { data, error } = await deps.client.rpc("expire_data_exports", { p_limit: 20 });
  if (error) throw new Error(`expire_data_exports: ${error.message}`);
  const expired = parse(expiredSchema, data, "expire_data_exports");
  for (const item of expired) {
    try {
      await deps.remove(item.paths);
    } catch (err) {
      // The request no longer lists them: delete these by hand.
      logger.error("data export files not deleted", {
        data_request_id: item.id,
        paths: item.paths,
        err,
      });
    }
  }
  return expired.length;
}

async function failExport(deps: ExportJobDeps, id: string): Promise<"processing" | "failed"> {
  const { data, error } = await deps.client.rpc("fail_data_export", {
    p_id: id,
    p_error: FAILED_MESSAGE,
  });
  if (error) {
    logger.error("data export failure not recorded", { data_request_id: id, err: error });
    return "processing";
  }
  return data === "failed" ? "failed" : "processing";
}

export async function runDataExports(
  options: { budgetMs?: number; deps?: ExportJobDeps; limits?: Partial<ExportLimits> } = {},
): Promise<DataExportRun> {
  const deps = options.deps ?? defaultDeps();
  const limits = { ...EXPORT_LIMITS, ...options.limits };
  const deadline = deps.now() + (options.budgetMs ?? RUN_BUDGET_MS);
  const run: DataExportRun = { finished: 0, continuing: 0, retrying: 0, failed: 0, expired: 0 };

  run.expired = await removeExpired(deps);
  while (deps.now() < deadline) {
    const { data, error } = await deps.client.rpc("claim_data_export", {
      p_lock_seconds: LOCK_SECONDS,
    });
    if (error) throw new Error(`claim_data_export: ${error.message}`);
    const claimed = parse(claimedSchema, data, "claim_data_export");
    if (!claimed) break;
    try {
      const outcome = await new ExportBuild(deps, limits, claimed, deadline).run();
      run[outcome === "ready" ? "finished" : "continuing"] += 1;
    } catch (err) {
      logger.warn("data export run failed", { data_request_id: claimed.id, err });
      run[(await failExport(deps, claimed.id)) === "failed" ? "failed" : "retrying"] += 1;
    }
  }
  if (sum(Object.values(run)) > 0) logger.info("data export run", { ...run });
  return run;
}

/** Starts the job once the response is sent, so a small export is ready in moments. */
export function startDataExportSoon(): void {
  after(async () => {
    try {
      await runDataExports({ budgetMs: KICK_BUDGET_MS });
    } catch (err) {
      logger.warn("data export not started", { err });
    }
  });
}
