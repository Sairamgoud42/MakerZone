/**
 * What goes in a data export's ZIP files (Task 12.6), as text: the README,
 * each table as CSV and JSON, the team, the manifest, and safe names for the
 * uploaded files. Pure: the job (export-job.ts) reads and writes.
 *
 *   README.txt                 what is where (part 1)
 *   business.json              the business's details (part 1)
 *   team.csv, team.json        its team: names, emails, roles (part 1)
 *   csv/<table>.csv            each table; big ones continue in <table>-2.csv …
 *   json/<table>.json          the same rows, values exactly as stored
 *   files/<id>-<name>          uploaded files (csv/files.csv says what each is)
 *   support/<id>-<name>        files attached to support tickets
 *   manifest.json              rows per table, files, what is left out (last part)
 */
import { toCsv, type Cell } from "@/services/spreadsheets";

export type Row = Record<string, unknown>;

export interface PlanTable {
  name: string;
  rows: number;
  note: string;
  columns: string[];
}

export interface TeamMember {
  user_id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  is_owner: boolean;
  all_branches: boolean;
  joined_at: string | null;
  roles: string[];
}

const encoder = new TextEncoder();
export const utf8 = (text: string) => encoder.encode(text);

/** A value as a spreadsheet cell: objects as JSON, booleans as true/false, null empty. */
export function cellOf(value: unknown): Cell {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return value;
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  return JSON.stringify(value);
}

/** The rows as CSV, with these columns (a header row even when there are none). */
export function tableCsv(columns: readonly string[], rows: readonly Row[]): string {
  return toCsv([columns, ...rows.map((row) => columns.map((c) => cellOf(row[c])))]);
}

/** The rows as a JSON array, one row per line. */
export function tableJson(rows: readonly Row[]): string {
  if (rows.length === 0) return "[]\n";
  return `[\n${rows.map((row) => JSON.stringify(row)).join(",\n")}\n]\n`;
}

/** csv/customers.csv, then csv/customers-2.csv for the next rows of a big table. */
export function tableEntryName(table: string, chunk: number, format: "csv" | "json"): string {
  return `${format}/${table}${chunk > 1 ? `-${chunk}` : ""}.${format}`;
}

export const TEAM_COLUMNS = [
  "name",
  "email",
  "phone",
  "status",
  "is_owner",
  "all_branches",
  "roles",
  "joined_at",
  "user_id",
] as const;

export function teamCsv(team: readonly TeamMember[]): string {
  return tableCsv(
    TEAM_COLUMNS,
    team.map((m) => ({ ...m, roles: m.roles.join(", ") })),
  );
}

const UNSAFE = new Set(["/", "\\", ":", "*", "?", '"', "<", ">", "|"]);

/**
 * A file's name inside the ZIP: its id (as in csv/files.csv) and its original
 * name, without anything that could leave the folder or confuse an unzipper.
 */
export function fileEntryName(
  folder: "files" | "support",
  id: string,
  originalName: string | null,
): string {
  const cleaned = Array.from((originalName ?? "").normalize("NFC"), (char) =>
    char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 || UNSAFE.has(char) ? "_" : char,
  )
    .join("")
    .replace(/^\.+/, "")
    .trim();
  const name = cleaned.length > 100 ? cleaned.slice(cleaned.length - 100) : cleaned;
  return `${folder}/${id}${name ? `-${name}` : ""}`;
}

export interface ReadmeFacts {
  businessName: string;
  requestedAt: string;
  days: number;
}

export function readmeText({ businessName, requestedAt, days }: ReadmeFacts): string {
  return [
    `Data export of ${businessName} from MakerZone`,
    `Asked for at ${requestedAt} (UTC).`,
    "",
    "This export holds your customers' and team's personal details. Keep it somewhere safe,",
    "and delete it when you no longer need it.",
    "",
    "What is where",
    "  business.json        your business's details",
    "  team.csv, team.json  your team: names, emails, roles",
    "  csv/                 each table as a spreadsheet (UTF-8). Big tables continue in",
    "                       files named <table>-2.csv, <table>-3.csv and so on.",
    "  json/                the same rows, with values exactly as stored",
    "  files/               the files you uploaded; csv/files.csv says what each one is for",
    "  support/             files attached to your support tickets",
    "  manifest.json        rows in each table, the files, and what is not exported and why",
    "                       (in the last part when the export has more than one)",
    "",
    "Notes",
    "  - In the CSV files, a cell that starts with = + - or @ begins with ' so that",
    "    spreadsheets don't run it as a formula. The JSON files have the exact values.",
    "  - Dates and times are in UTC (ISO 8601).",
    "  - Ids join the tables: customers.id is customer_id in appointments, invoices …",
    "  - Left out: one-time codes and sign-in sessions, message queues, internal",
    "    counters and totals worked out from other tables, and your online payment",
    "    keys. manifest.json lists them.",
    `  - Large exports come in parts of up to 45 MB. Each part is a ZIP file of its own;`,
    "    together they hold everything.",
    "",
    `The download links work for ${days} days after the export is ready.`,
    "",
  ].join("\n");
}
