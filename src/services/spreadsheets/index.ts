/**
 * Spreadsheet adapter (§28): reads CSV and Excel (.xlsx) files into rows of
 * text, and writes them. Modules decide what the columns mean.
 *
 *   - Reading: the first sheet; every cell as text (dates as YYYY-MM-DD).
 *     Each row keeps its row number, for error reports.
 *   - Writing CSV: UTF-8 with a BOM (Excel opens it correctly); a cell that
 *     starts with = + - @ tab or CR gets a leading ' so spreadsheets never run
 *     it as a formula (CSV injection, §8.E).
 *   - Writing Excel: cells are written as text or numbers, never formulas.
 *   - Excel files are zip archives: their unpacked size is checked first, so
 *     a small file can't expand into gigabytes (zip bomb).
 */
import "server-only";

import ExcelJS from "exceljs";
import Papa from "papaparse";

import { AppError } from "@/lib/errors";

export type SpreadsheetFormat = "csv" | "xlsx";

export const CONTENT_TYPES: Record<SpreadsheetFormat, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export interface SheetRow {
  /** 1 for the header row. */
  line: number;
  cells: string[];
}

/** Unpacked, an Excel file may be at most this big. */
const MAX_UNZIPPED_BYTES = 64 * 1024 * 1024;

const unreadable = (message: string, cause?: unknown) =>
  new AppError("VALIDATION_FAILED", {
    message,
    details: { issues: [{ path: "file", message }] },
    ...(cause instanceof Error ? { cause } : {}),
  });

/** By its content: an Excel file is a zip ("PK\x03\x04"); text is CSV. */
export function spreadsheetFormat(fileName: string, head: Uint8Array): SpreadsheetFormat | null {
  const zip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  const ext = fileName.toLowerCase().slice(fileName.lastIndexOf(".") + 1);
  if (zip) return ext === "xlsx" ? "xlsx" : null;
  if (ext !== "csv" && ext !== "txt") return null;
  return head.subarray(0, 512).includes(0) ? null : "csv";
}

/** The total unpacked size a zip archive declares (its central directory). */
export function zipUnpackedSize(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // End of central directory: the last 0x06054b50, within the final 64 KB + 22.
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;
    const entries = view.getUint16(i + 10, true);
    let offset = view.getUint32(i + 16, true);
    let total = 0;
    for (let n = 0; n < entries; n++) {
      if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) return null;
      total += view.getUint32(offset + 24, true);
      offset +=
        46 +
        view.getUint16(offset + 28, true) +
        view.getUint16(offset + 30, true) +
        view.getUint16(offset + 32, true);
    }
    return total;
  }
  return null;
}

function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    // Older Excel versions save "CSV" in the Windows code page.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

/** An Excel cell's value as text. */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
  }
  if (typeof value === "object") {
    if ("richText" in value) return value.richText.map((r) => r.text).join("");
    if ("formula" in value || "sharedFormula" in value) {
      return cellText((value as { result?: ExcelJS.CellValue }).result ?? null);
    }
    if ("text" in value) return String((value as { text: unknown }).text ?? "");
    if ("error" in value) return "";
    return "";
  }
  return String(value);
}

/**
 * The first sheet's rows, without empty ones. At most `maxRows` rows after
 * the header; more is refused.
 */
export async function readSpreadsheet(
  bytes: Uint8Array,
  format: SpreadsheetFormat,
  maxRows: number,
): Promise<SheetRow[]> {
  const tooMany = () =>
    unreadable(`Import at most ${maxRows.toLocaleString("en-IN")} rows at a time.`);
  const rows: SheetRow[] = [];

  if (format === "csv") {
    const parsed = Papa.parse<string[]>(decodeText(bytes), { skipEmptyLines: false });
    parsed.data.forEach((cells, index) => {
      if (cells.some((c) => c.trim() !== "")) rows.push({ line: index + 1, cells });
    });
    if (rows.length > maxRows + 1) throw tooMany();
    return rows;
  }

  const unpacked = zipUnpackedSize(bytes);
  if (unpacked === null || unpacked > MAX_UNZIPPED_BYTES) {
    throw unreadable("This Excel file can't be read. Save it again as .xlsx or CSV.");
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    );
  } catch (error) {
    throw unreadable("This Excel file can't be read. Save it again as .xlsx or CSV.", error);
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  if (sheet.actualRowCount > maxRows + 1) throw tooMany();
  sheet.eachRow({ includeEmpty: false }, (row, line) => {
    const values = row.values as ExcelJS.CellValue[];
    const cells = values.slice(1).map((v) => cellText(v));
    if (cells.some((c) => c.trim() !== "")) rows.push({ line, cells });
  });
  return rows;
}

const FORMULA_START = /^[=+\-@\t\r]/;

/** CSV-injection guard: a leading ' keeps a spreadsheet from running the cell. */
export function safeCsvCell(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

export type Cell = string | number | null | undefined;

export function toCsv(rows: readonly (readonly Cell[])[]): string {
  const text = rows.map((row) =>
    row.map((cell) => (typeof cell === "number" ? String(cell) : safeCsvCell(cell ?? ""))),
  );
  return `\uFEFF${Papa.unparse(text, { newline: "\r\n", quotes: false })}\r\n`;
}

export interface XlsxSheet {
  name: string;
  rows: readonly (readonly Cell[])[];
  /** Column widths in characters. */
  widths?: readonly number[];
  /** Bold the first row and keep it in view while scrolling. */
  header?: boolean;
}

export async function toXlsx(sheets: readonly XlsxSheet[]): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "MakerZone";
  for (const s of sheets) {
    const sheet = workbook.addWorksheet(
      s.name,
      s.header ? { views: [{ state: "frozen", ySplit: 1 }] } : {},
    );
    for (const row of s.rows) {
      // Strings stay strings: Excel never evaluates them as formulas.
      sheet.addRow(row.map((cell) => (cell === undefined ? null : cell)));
    }
    if (s.header) sheet.getRow(1).font = { bold: true };
    s.widths?.forEach((width, i) => {
      sheet.getColumn(i + 1).width = width;
    });
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
