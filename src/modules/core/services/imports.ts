/**
 * Imports (§8.E, Task 6.12): customers and services from CSV or Excel.
 *
 *   1. checkImportFile reads the file (src/services/spreadsheets), matches the
 *      header to the template's columns, checks every row with the forms'
 *      schemas, finds duplicates (in the file and among existing records)
 *      and stores the job with create_import_job(): the ready rows and every
 *      problem. Nothing is imported yet; the job is the preview.
 *   2. runImportJob → commit_import_job(): the ready rows, each through
 *      create_customer / create_service, in one transaction with the result.
 *   3. The problems can be downloaded as a CSV (row, column, problem).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import { formatPhone } from "@/modules/customers";
import {
  CONTENT_TYPES,
  readSpreadsheet,
  spreadsheetFormat,
  toCsv,
  toXlsx,
  type SpreadsheetFormat,
} from "@/services/spreadsheets";
import type { Database, Json } from "@/types/database";

import {
  IMPORT_COLUMNS,
  IMPORT_ENTITY_LABELS,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  checkCustomerRow,
  checkServiceRow,
  duplicateKeys,
  importTemplate,
  matchHeader,
  type ImportEntity,
  type ReadyRow,
  type RowProblem,
} from "../imports";
import { listTaxRates } from "./tax";

type Client = SupabaseClient<Database>;

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const ERRORS: DatabaseErrorOptions = {
  codes: {
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message), cause: e }),
    P0002: (e) => new AppError("NOT_FOUND", { message: sentence(e.message), cause: e }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};
const importError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const fileProblem = (message: string) =>
  new AppError("VALIDATION_FAILED", { message, details: { issues: [{ path: "file", message }] } });

export type ImportStatus =
  "validated" | "completed" | "partially_completed" | "failed" | "cancelled";

export interface ImportJobSummary {
  id: string;
  entity: ImportEntity;
  fileName: string | null;
  status: ImportStatus;
  /** Data rows in the file. */
  rowsTotal: number;
  /** Ready to import (while the job waits). */
  rowsReady: number;
  rowsSucceeded: number;
  rowsFailed: number;
  problemCount: number;
  createdAt: string;
  completedAt: string | null;
}

export interface ImportJob extends ImportJobSummary {
  /** The first ready rows, for the preview. */
  preview: { columns: string[]; rows: string[][] };
  /** The problems, by row (the first 200; the CSV report has every one). */
  problems: RowProblem[];
}

const PREVIEW_ROWS = 20;
const PROBLEMS_SHOWN = 200;

const SUMMARY_COLUMNS =
  "id, entity, file_name, status, rows_total, ready_count, rows_succeeded, rows_failed, problem_count, created_at, completed_at";

type SummaryRow = Pick<
  Database["public"]["Tables"]["import_jobs"]["Row"],
  | "id"
  | "entity"
  | "file_name"
  | "status"
  | "rows_total"
  | "ready_count"
  | "rows_succeeded"
  | "rows_failed"
  | "problem_count"
  | "created_at"
  | "completed_at"
>;

function toSummary(r: SummaryRow): ImportJobSummary {
  return {
    id: r.id,
    entity: r.entity as ImportEntity,
    fileName: r.file_name,
    status: r.status as ImportStatus,
    rowsTotal: r.rows_total,
    rowsReady: r.ready_count,
    rowsSucceeded: r.rows_succeeded,
    rowsFailed: r.rows_failed,
    problemCount: r.problem_count,
    createdAt: r.created_at,
    completedAt: r.completed_at,
  };
}

const problemSchema = z.object({
  line: z.number(),
  column: z.string().nullable().optional(),
  message: z.string(),
});
const readySchema = z.object({
  line: z.number(),
  data: z.record(z.string(), z.unknown()),
  category: z.string().optional(),
});

function problemsOf(value: unknown): RowProblem[] {
  const parsed = z.array(problemSchema).safeParse(value);
  return (parsed.success ? parsed.data : [])
    .map((p) => ({ line: p.line, column: p.column ?? null, message: sentence(p.message) }))
    .sort((a, b) => a.line - b.line);
}

function previewOf(entity: ImportEntity, value: unknown): ImportJob["preview"] {
  const parsed = z.array(readySchema).safeParse(value ?? []);
  const rows = (parsed.success ? parsed.data : []).slice(0, PREVIEW_ROWS);
  const text = (v: unknown) => (v === undefined || v === null ? "" : String(v));
  if (entity === "customers") {
    return {
      columns: ["Row", "Name", "Phone", "Email"],
      rows: rows.map((r) => [
        String(r.line),
        text(r.data.full_name),
        formatPhone(text(r.data.phone_e164) || null),
        text(r.data.email),
      ]),
    };
  }
  return {
    columns: ["Row", "Name", "Category", "Duration", "Price"],
    rows: rows.map((r) => [
      String(r.line),
      text(r.data.name),
      r.category ?? "",
      `${text(r.data.duration_min)} min`,
      text(r.data.price),
    ]),
  };
}

// ── Checking a file ────────────────────────────────────────────────────────

/** Drops rows that repeat a key of an earlier row, or of an existing record. */
async function withoutDuplicates(
  client: Client,
  tenantId: string,
  entity: ImportEntity,
  ready: ReadyRow[],
  problems: RowProblem[],
): Promise<ReadyRow[]> {
  const seen = new Map<string, number>();
  const unique: ReadyRow[] = [];
  for (const row of ready) {
    const keys = duplicateKeys(entity, row);
    const repeat = keys.find((k) => seen.has(`${k.field}|${k.value}`));
    if (repeat) {
      problems.push({
        line: row.line,
        column: repeat.field,
        message: `The same ${repeat.field.toLowerCase()} is on row ${seen.get(`${repeat.field}|${repeat.value}`)}.`,
      });
      continue;
    }
    for (const k of keys) seen.set(`${k.field}|${k.value}`, row.line);
    unique.push(row);
  }
  if (unique.length === 0) return unique;

  const values = (field: string) =>
    [...seen.keys()].filter((k) => k.startsWith(`${field}|`)).map((k) => k.slice(field.length + 1));
  const { data, error } = await client.rpc("find_existing_keys", {
    p_tenant_id: tenantId,
    p_entity: entity,
    p_values:
      entity === "customers"
        ? { phones: values("Phone"), emails: values("Email"), codes: values("Customer code") }
        : { names: values("Name") },
  });
  if (error) throw importError(error);
  const found = z.record(z.string(), z.array(z.string())).parse(data ?? {});
  const existing = new Set<string>([
    ...(found.phones ?? []).map((v) => `Phone|${v}`),
    ...(found.emails ?? []).map((v) => `Email|${v.toLowerCase()}`),
    ...(found.codes ?? []).map((v) => `Customer code|${v}`),
    ...(found.names ?? []).map((v) => `Name|${v.toLowerCase()}`),
  ]);
  const what = entity === "customers" ? "A customer" : "A service";
  return unique.filter((row) => {
    const clash = duplicateKeys(entity, row).find((k) => existing.has(`${k.field}|${k.value}`));
    if (!clash) return true;
    problems.push({
      line: row.line,
      column: clash.field,
      message: `${what} with this ${clash.field.toLowerCase()} already exists.`,
    });
    return false;
  });
}

/** Reads and checks a file, and stores it as a job waiting to be imported. */
export async function checkImportFile(
  client: Client,
  tenantId: string,
  input: { entity: ImportEntity; fileName: string; bytes: Uint8Array },
): Promise<ImportJob> {
  const { entity, fileName, bytes } = input;
  if (bytes.length === 0) throw fileProblem("This file is empty.");
  if (bytes.length > IMPORT_MAX_BYTES) throw fileProblem("The file must be at most 4 MB.");
  const format = spreadsheetFormat(fileName, bytes.subarray(0, 512));
  if (!format) throw fileProblem("Use an Excel (.xlsx) or CSV file.");

  const rows = await readSpreadsheet(bytes, format, IMPORT_MAX_ROWS);
  const [header, ...data] = rows;
  if (!header) throw fileProblem("This file is empty.");
  const match = matchHeader(entity, header.cells);
  if (match.missing.length > 0) {
    throw fileProblem(
      `The first row needs these columns: ${match.missing.join(", ")}. Start from the template.`,
    );
  }
  if (data.length === 0) throw fileProblem("This file has a header but no rows.");

  const rates = entity === "services" ? await listTaxRates(client, tenantId) : [];
  const ready: ReadyRow[] = [];
  const problems: RowProblem[] = [];
  for (const row of data) {
    const values: Record<string, string> = {};
    match.keys.forEach((key, i) => {
      if (key) values[key] = row.cells[i] ?? "";
    });
    const checked =
      entity === "customers"
        ? checkCustomerRow(row.line, values)
        : checkServiceRow(row.line, values, rates);
    if (checked.ready) ready.push(checked.ready);
    problems.push(...checked.problems);
  }
  const kept = await withoutDuplicates(client, tenantId, entity, ready, problems);

  const { data: id, error } = await client.rpc("create_import_job", {
    p_tenant_id: tenantId,
    p_data: {
      entity,
      file_name: fileName.slice(0, 255),
      rows_total: data.length,
      rows: kept as unknown as Json,
      errors: problems.sort((a, b) => a.line - b.line) as unknown as Json,
    },
  });
  if (error) throw importError(error);
  return getImportJob(client, tenantId, id);
}

// ── Jobs ───────────────────────────────────────────────────────────────────

export async function getImportJob(
  client: Client,
  tenantId: string,
  id: string,
): Promise<ImportJob> {
  const { data, error } = await client
    .from("import_jobs")
    .select(`${SUMMARY_COLUMNS}, rows, errors`)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw importError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Import not found." });
  const summary = toSummary(data);
  return {
    ...summary,
    preview: previewOf(summary.entity, data.rows),
    problems: problemsOf(data.errors).slice(0, PROBLEMS_SHOWN),
  };
}

/** The latest imports, newest first. */
export async function listImportJobs(
  client: Client,
  tenantId: string,
  limit = 20,
): Promise<ImportJobSummary[]> {
  const { data, error } = await client
    .from("import_jobs")
    .select(SUMMARY_COLUMNS)
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw importError(error);
  return (data ?? []).map(toSummary);
}

/** Imports the ready rows (once: running it again returns the result). */
export async function runImportJob(
  client: Client,
  tenantId: string,
  id: string,
): Promise<ImportJob> {
  const { error } = await client.rpc("commit_import_job", { p_job_id: id });
  if (error) throw importError(error);
  return getImportJob(client, tenantId, id);
}

export async function cancelImportJob(client: Client, id: string): Promise<void> {
  const { error } = await client.rpc("cancel_import_job", { p_job_id: id });
  if (error) throw importError(error);
}

export interface DownloadFile {
  fileName: string;
  contentType: string;
  body: Uint8Array | string;
}

/** Every problem of an import: row, column, problem (CSV). */
export async function importProblemsFile(
  client: Client,
  tenantId: string,
  id: string,
): Promise<DownloadFile> {
  const { data, error } = await client
    .from("import_jobs")
    .select("entity, errors, created_at")
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw importError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Import not found." });
  const rows = problemsOf(data.errors).map((p) => [p.line, p.column ?? "", p.message]);
  return {
    fileName: `${data.entity}-import-problems-${data.created_at.slice(0, 10)}.csv`,
    contentType: CONTENT_TYPES.csv,
    body: toCsv([["Row", "Column", "Problem"], ...rows]),
  };
}

/** The template to fill in: the header, an example row and (Excel) notes on each column. */
export async function importTemplateFile(
  entity: ImportEntity,
  format: SpreadsheetFormat,
): Promise<DownloadFile> {
  const template = importTemplate(entity);
  const fileName = `${entity}-template.${format}`;
  if (format === "csv") {
    return {
      fileName,
      contentType: CONTENT_TYPES.csv,
      body: toCsv([template.header, template.example]),
    };
  }
  const widths = IMPORT_COLUMNS[entity].map((c) => Math.max(14, c.label.length + 4));
  return {
    fileName,
    contentType: CONTENT_TYPES.xlsx,
    body: await toXlsx([
      {
        name: IMPORT_ENTITY_LABELS[entity],
        rows: [template.header, template.example],
        widths,
        header: true,
      },
      { name: "How to fill", rows: template.notes, widths: [24, 10, 80], header: true },
    ]),
  };
}
