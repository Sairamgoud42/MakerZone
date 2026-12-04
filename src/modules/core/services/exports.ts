/**
 * Exports (§8.E, Task 6.12): customers and services as CSV or Excel, in the
 * import template's columns, so an export can be edited and imported again.
 * Read through RLS; record_export() checks core.import_export.export and the
 * record's view permission, and audits the download (customer lists hold
 * personal data). CSV cells are guarded against formula injection.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { toAppErrorFromDatabase } from "@/lib/supabase/errors";
import { formatPhone } from "@/modules/customers";
import {
  CONTENT_TYPES,
  toCsv,
  toXlsx,
  type Cell,
  type SpreadsheetFormat,
} from "@/services/spreadsheets";
import type { Database } from "@/types/database";

import { IMPORT_COLUMNS, IMPORT_ENTITY_LABELS, type ImportEntity } from "../imports";
import type { DownloadFile } from "./imports";

type Client = SupabaseClient<Database>;

const PAGE = 1000;
/** A larger export needs background processing (later). */
const MAX_ROWS = 50_000;

const yesNo = (value: boolean | null) => (value === null ? "" : value ? "yes" : "no");

async function pages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error) throw toAppErrorFromDatabase(error as Parameters<typeof toAppErrorFromDatabase>[0]);
    all.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return all;
}

async function customerRows(client: Client, tenantId: string): Promise<Cell[][]> {
  const customers = await pages((from, to) =>
    client
      .from("customers")
      .select(
        "full_name, phone_e164, email, code, gender, dob, anniversary, address, notes, marketing_consent",
      )
      .eq("tenant_id", tenantId)
      .is("deleted_at", null)
      .order("created_at")
      .order("id")
      .range(from, to),
  );
  return customers.map((c) => {
    const address = (c.address ?? {}) as Record<string, string>;
    return [
      c.full_name,
      formatPhone(c.phone_e164),
      c.email,
      c.code,
      c.gender,
      c.dob,
      c.anniversary,
      address.line1,
      address.line2,
      address.city,
      address.state,
      address.pincode,
      c.notes,
      yesNo(c.marketing_consent),
    ];
  });
}

async function serviceRows(client: Client, tenantId: string): Promise<Cell[][]> {
  const [services, categories, rates] = await Promise.all([
    pages((from, to) =>
      client
        .from("services")
        .select(
          "name, category_id, duration_min, price, tax_rate_id, price_includes_tax, sac_code, buffer_before_min, buffer_after_min, is_online_bookable, description",
        )
        .eq("tenant_id", tenantId)
        .is("deleted_at", null)
        .order("name")
        .range(from, to),
    ),
    client.from("service_categories").select("id, name").eq("tenant_id", tenantId),
    client.from("tax_rates").select("id, name").eq("tenant_id", tenantId),
  ]);
  const category = new Map((categories.data ?? []).map((c) => [c.id, c.name]));
  const rate = new Map((rates.data ?? []).map((r) => [r.id, r.name]));
  return services.map((s) => [
    s.name,
    s.category_id ? (category.get(s.category_id) ?? "") : "",
    s.duration_min,
    Number(s.price),
    s.tax_rate_id ? (rate.get(s.tax_rate_id) ?? "") : "",
    yesNo(s.price_includes_tax),
    s.sac_code,
    s.buffer_before_min,
    s.buffer_after_min,
    yesNo(s.is_online_bookable),
    s.description,
  ]);
}

export async function exportRecords(
  client: Client,
  tenantId: string,
  entity: ImportEntity,
  format: SpreadsheetFormat,
): Promise<DownloadFile & { rows: number }> {
  const rows =
    entity === "customers"
      ? await customerRows(client, tenantId)
      : await serviceRows(client, tenantId);
  const { error } = await client.rpc("record_export", {
    p_tenant_id: tenantId,
    p_entity: entity,
    p_format: format,
    p_rows: rows.length,
  });
  if (error) throw toAppErrorFromDatabase(error);

  const header = IMPORT_COLUMNS[entity].map((c) => c.label);
  const fileName = `${entity}-${new Date().toISOString().slice(0, 10)}.${format}`;
  if (format === "csv") {
    return {
      fileName,
      contentType: CONTENT_TYPES.csv,
      body: toCsv([header, ...rows]),
      rows: rows.length,
    };
  }
  return {
    fileName,
    contentType: CONTENT_TYPES.xlsx,
    body: await toXlsx([
      {
        name: IMPORT_ENTITY_LABELS[entity],
        rows: [header, ...rows],
        widths: IMPORT_COLUMNS[entity].map((c) => Math.max(14, c.label.length + 4)),
        header: true,
      },
    ]),
    rows: rows.length,
  };
}
