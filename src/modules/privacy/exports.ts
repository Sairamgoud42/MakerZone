/**
 * Data exports (§8.N, Task 12.6): an owner asks for everything the business
 * keeps in MakerZone, a background job writes it as ZIP files (CSV and JSON
 * per table, plus the uploaded files), and owners download them for 7 days.
 * Client-safe: labels, limits, shapes and links.
 */
import { z } from "zod";

export const DATA_EXPORT_STATUSES = [
  "requested",
  "processing",
  "ready",
  "failed",
  "expired",
] as const;
export type DataExportStatus = (typeof DATA_EXPORT_STATUSES)[number];

export const DATA_EXPORT_STATUS_LABEL: Record<DataExportStatus, string> = {
  requested: "Waiting to start",
  processing: "Being prepared",
  ready: "Ready",
  failed: "Couldn't be made",
  expired: "Expired",
};

/** A finished export can be downloaded this long. */
export const DATA_EXPORT_DAYS = 7;
/** Exports an owner can ask for in 24 hours. */
export const DATA_EXPORTS_PER_DAY = 3;

export interface DataExportPart {
  /** From 1. */
  number: number;
  sizeBytes: number;
}

export interface DataExportSummary {
  /** Tables with at least one row. */
  tables: number;
  rows: number;
  files: number;
  /** Files whose stored copy wasn't found. */
  missingFiles: number;
  bytes: number;
}

export interface DataExport {
  id: string;
  status: DataExportStatus;
  requestedAt: string;
  /** Who asked (their name), when they still have an account. */
  requestedBy: string | null;
  completedAt: string | null;
  expiresAt: string | null;
  /** Only while it can be downloaded. */
  parts: DataExportPart[];
  summary: DataExportSummary | null;
  /** Why it couldn't be made. */
  error: string | null;
}

/** Waiting or being prepared: the page looks again shortly. */
export const isExportOpen = (e: Pick<DataExport, "status">) =>
  e.status === "requested" || e.status === "processing";

export const dataExportPartParamsSchema = z.object({
  id: z.uuid(),
  part: z.coerce.number().int().min(1).max(100_000),
});

/** The link that downloads a part (a short signed link, made on each click). */
export const dataExportPartHref = (id: string, part: number) =>
  `/api/v1/data-exports/${id}/parts/${part}`;

/** makerzone-glow-salon-2027-01-17.zip, or …-part-2-of-3.zip */
export function dataExportFileName(
  slug: string,
  requestedAt: string,
  part: number,
  parts: number,
): string {
  const day = requestedAt.slice(0, 10);
  return parts > 1
    ? `makerzone-${slug}-${day}-part-${part}-of-${parts}.zip`
    : `makerzone-${slug}-${day}.zip`;
}
