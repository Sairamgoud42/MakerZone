/**
 * Import / export (§8.E, Task 6.12) for customers and services, and opening
 * stock (Task 13.3, FR-INV-12): the columns of each template, how a file's
 * header is matched to them, and how each row is checked: with the same
 * rules as the forms, so an imported record obeys the same rules as one typed
 * in. Client-safe and pure; reading files and storing the job is done by the
 * server (services/imports.ts).
 */
import { z } from "zod";

import { createCustomerSchema } from "@/modules/customers";

import { createServiceSchema } from "./catalog";

export const IMPORT_ENTITIES = ["customers", "services", "opening_stock"] as const;
export type ImportEntity = (typeof IMPORT_ENTITIES)[number];
export const IMPORT_ENTITY_LABELS: Record<ImportEntity, string> = {
  customers: "Customers",
  services: "Services",
  opening_stock: "Opening stock",
};
export const importEntitySchema = z.enum(IMPORT_ENTITIES, {
  error: "Choose what to import.",
});

/** What can be exported. Opening stock is imported once; stock reports export it (later). */
export const EXPORT_ENTITIES = ["customers", "services"] as const satisfies readonly ImportEntity[];
export type ExportEntity = (typeof EXPORT_ENTITIES)[number];
export const exportEntitySchema = z.enum(EXPORT_ENTITIES, {
  error: "Choose customers or services.",
});

/**
 * Larger files need background processing (later). 4 MB stays under the
 * hosting limit for a request body (4.5 MB).
 */
export const IMPORT_MAX_ROWS = 1000;
export const IMPORT_MAX_BYTES = 4 * 1024 * 1024;

export const SPREADSHEET_FORMATS = ["xlsx", "csv"] as const;
export const spreadsheetFormatSchema = z.enum(SPREADSHEET_FORMATS).default("xlsx");

export interface ImportColumn {
  key: string;
  label: string;
  required?: boolean;
  /** What to write, for the template's notes. */
  hint: string;
  /** The template's example row. */
  example: string;
  /** Other headings understood for this column. */
  aliases?: readonly string[];
}

export const IMPORT_COLUMNS: Record<ImportEntity, readonly ImportColumn[]> = {
  customers: [
    {
      key: "fullName",
      label: "Name",
      required: true,
      hint: "Up to 200 characters.",
      example: "Asha Rao",
      aliases: ["full name", "customer name", "customer"],
    },
    {
      key: "phone",
      label: "Phone",
      hint: "A 10-digit Indian number, or + and the country code.",
      example: "98765 43210",
      aliases: ["mobile", "phone number", "mobile number", "contact"],
    },
    {
      key: "email",
      label: "Email",
      hint: "One address.",
      example: "asha@example.com",
      aliases: ["email address", "e-mail"],
    },
    {
      key: "code",
      label: "Customer code",
      hint: "Your own reference: up to 20 letters, digits, /, _ or -.",
      example: "C-0001",
      aliases: ["code", "customer id"],
    },
    { key: "gender", label: "Gender", hint: "female, male or other.", example: "female" },
    {
      key: "dob",
      label: "Date of birth",
      hint: "YYYY-MM-DD or DD/MM/YYYY.",
      example: "1990-05-14",
      aliases: ["dob", "birthday", "birth date"],
    },
    { key: "anniversary", label: "Anniversary", hint: "YYYY-MM-DD or DD/MM/YYYY.", example: "" },
    {
      key: "line1",
      label: "Address line 1",
      hint: "",
      example: "12 MG Road",
      aliases: ["address", "address 1"],
    },
    { key: "line2", label: "Address line 2", hint: "", example: "", aliases: ["address 2"] },
    { key: "city", label: "City", hint: "", example: "Bengaluru" },
    { key: "state", label: "State", hint: "", example: "Karnataka" },
    {
      key: "pincode",
      label: "PIN code",
      hint: "",
      example: "560001",
      aliases: ["pincode", "pin", "postal code", "zip"],
    },
    { key: "notes", label: "Notes", hint: "Up to 2000 characters.", example: "" },
    {
      key: "marketingConsent",
      label: "Agreed to offers",
      hint: "yes or no (no if blank).",
      example: "no",
      aliases: ["marketing consent", "consent", "offers"],
    },
  ],
  services: [
    {
      key: "name",
      label: "Name",
      required: true,
      hint: "Up to 120 characters.",
      example: "Haircut",
      aliases: ["service", "service name"],
    },
    {
      key: "category",
      label: "Category",
      hint: "Matched by name; created if new.",
      example: "Hair",
    },
    {
      key: "durationMin",
      label: "Duration (minutes)",
      required: true,
      hint: "Whole minutes, 1 to 1440.",
      example: "30",
      aliases: ["duration", "minutes", "time"],
    },
    {
      key: "price",
      label: "Price",
      required: true,
      hint: "In rupees, up to 2 decimals.",
      example: "500",
      aliases: ["rate", "amount"],
    },
    {
      key: "taxRate",
      label: "Tax rate",
      hint: "A tax rate's name or its %, e.g. GST 18% or 18. Blank: none.",
      example: "18",
      aliases: ["gst", "tax", "gst rate"],
    },
    {
      key: "priceIncludesTax",
      label: "Price includes tax",
      hint: "yes or no; blank uses the business setting.",
      example: "",
      aliases: ["inclusive", "tax inclusive"],
    },
    {
      key: "sacCode",
      label: "SAC code",
      hint: "4–8 digits, e.g. 999721.",
      example: "999721",
      aliases: ["sac", "hsn", "hsn/sac"],
    },
    {
      key: "bufferBeforeMin",
      label: "Minutes before",
      hint: "Time kept free before (0 if blank).",
      example: "0",
      aliases: ["buffer before"],
    },
    {
      key: "bufferAfterMin",
      label: "Minutes after",
      hint: "Time kept free after (0 if blank).",
      example: "10",
      aliases: ["buffer after"],
    },
    {
      key: "isOnlineBookable",
      label: "Online booking",
      hint: "yes or no (yes if blank).",
      example: "yes",
      aliases: ["bookable online", "online"],
    },
    { key: "description", label: "Description", hint: "Up to 1000 characters.", example: "" },
  ],
  opening_stock: [
    {
      key: "warehouse",
      label: "Warehouse",
      required: true,
      hint: "The warehouse's code (e.g. WH-1) or its name.",
      example: "WH-1",
      aliases: ["warehouse code", "warehouse name", "location", "store", "godown"],
    },
    {
      key: "product",
      label: "Product",
      hint: "For your reference; the SKU or barcode picks the item.",
      example: "Shampoo 200 ml",
      aliases: ["product name", "item", "item name"],
    },
    {
      key: "sku",
      label: "SKU",
      hint: "The item's SKU (any case). Blank: its barcode.",
      example: "SKU-00001",
      aliases: ["item code", "product code", "sku code"],
    },
    {
      key: "barcode",
      label: "Barcode",
      hint: "Picks the item when there's no SKU.",
      example: "",
      aliases: ["ean", "upc", "barcode number"],
    },
    {
      key: "quantity",
      label: "Quantity",
      required: true,
      hint: "On hand now: above 0, up to 3 decimals.",
      example: "12",
      aliases: ["qty", "stock", "opening stock", "opening quantity", "on hand"],
    },
    {
      key: "unitCost",
      label: "Cost each",
      hint: "What one cost, in rupees, up to 2 decimals. Blank: the item's purchase price.",
      example: "45",
      aliases: ["unit cost", "cost", "cost price", "purchase price", "rate"],
    },
  ],
};

const headingKey = (text: string) =>
  text
    .toLowerCase()
    .replace(/\*|\(optional\)|\(required\)/g, "")
    .replace(/[\s_]+/g, " ")
    .trim();

export interface HeaderMatch {
  /** The column key for each cell of the header (null: ignored). */
  keys: (string | null)[];
  /** Required columns the file lacks (labels). */
  missing: string[];
  /** Headings that match no column (ignored). */
  unknown: string[];
}

/** Matches a file's header to the columns: by label, key or alias, any case. */
export function matchHeader(entity: ImportEntity, header: readonly string[]): HeaderMatch {
  const columns = IMPORT_COLUMNS[entity];
  const byName = new Map<string, string>();
  for (const c of columns) {
    for (const name of [c.label, c.key, ...(c.aliases ?? [])]) byName.set(headingKey(name), c.key);
  }
  const seen = new Set<string>();
  const unknown: string[] = [];
  const keys = header.map((h) => {
    const key = byName.get(headingKey(h)) ?? null;
    if (!key) {
      if (h.trim()) unknown.push(h.trim());
      return null;
    }
    if (seen.has(key)) return null; // the first column with a heading wins
    seen.add(key);
    return key;
  });
  const missing = columns.filter((c) => c.required && !seen.has(c.key)).map((c) => c.label);
  return { keys, missing, unknown };
}

/** A cell as typed, without the ' our CSV exports add before = + - @. */
export function cleanCell(value: string | undefined): string {
  const text = (value ?? "").trim();
  return /^'[=+\-@]/.test(text) ? text.slice(1) : text;
}

/** yes / no / true / false / y / n / 1 / 0; blank → undefined; else the text (the schema refuses it). */
export function parseYesNo(value: string): boolean | undefined | string {
  const v = value.trim().toLowerCase();
  if (v === "") return undefined;
  if (["yes", "y", "true", "1"].includes(v)) return true;
  if (["no", "n", "false", "0"].includes(v)) return false;
  return value;
}

/** YYYY-MM-DD, or DD/MM/YYYY (also with - or .) → YYYY-MM-DD; else as given. */
export function parseDate(value: string): string {
  const v = value.trim();
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return v;
}

export interface RowProblem {
  /** The row in the file (1 is the header). */
  line: number;
  /** The column's label; null when it is about the whole row. */
  column: string | null;
  message: string;
}

/** A row ready to import: the input of create_customer / create_service. */
export interface ReadyRow {
  line: number;
  data: Record<string, unknown>;
  /** Services: the category's name (matched or created when importing). */
  category?: string;
}

export interface CheckedRow {
  ready: ReadyRow | null;
  problems: RowProblem[];
}

const labelOf = (entity: ImportEntity, key: string) =>
  IMPORT_COLUMNS[entity].find((c) => c.key === key)?.label ?? null;

function problemsFrom(
  entity: ImportEntity,
  line: number,
  error: z.ZodError,
  keyFor: (path: PropertyKey | undefined) => string,
): RowProblem[] {
  return error.issues.map((issue) => ({
    line,
    column: labelOf(entity, keyFor(issue.path[0])),
    message: issue.message,
  }));
}

const undefinedIfBlank = (value: string) => (value === "" ? undefined : value);

/** Without undefined values (blank cells leave the database defaults). */
const defined = (map: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(map).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  );

export function checkCustomerRow(
  line: number,
  values: Readonly<Record<string, string>>,
): CheckedRow {
  const v = (key: string) => cleanCell(values[key]);
  const gender = v("gender").toLowerCase();
  const parsed = createCustomerSchema.safeParse({
    fullName: v("fullName"),
    phone: v("phone"),
    email: v("email"),
    code: v("code"),
    gender: ({ f: "female", m: "male", o: "other" } as Record<string, string>)[gender] ?? gender,
    dob: v("dob") && parseDate(v("dob")),
    anniversary: v("anniversary") && parseDate(v("anniversary")),
    address: defined({
      line1: v("line1"),
      line2: v("line2"),
      city: v("city"),
      state: v("state"),
      pincode: v("pincode"),
    }),
    notes: v("notes"),
    marketingConsent: parseYesNo(v("marketingConsent")) ?? false,
  });
  if (!parsed.success) {
    return {
      ready: null,
      problems: problemsFrom("customers", line, parsed.error, (key) =>
        key === "address" ? "line1" : String(key),
      ),
    };
  }
  const c = parsed.data;
  return {
    ready: {
      line,
      data: defined({
        full_name: c.fullName,
        code: c.code,
        phone_e164: c.phone,
        email: c.email,
        gender: c.gender,
        dob: c.dob,
        anniversary: c.anniversary,
        address: c.address && Object.keys(c.address).length > 0 ? c.address : undefined,
        notes: c.notes,
        marketing_consent: c.marketingConsent || undefined,
      }),
    },
    problems: [],
  };
}

export interface ImportTaxRate {
  id: string;
  name: string;
  rate: number;
  cessRate: number;
  kind: string;
}

/** A tax rate by its name (any case) or its % ("18", "18%"), active rates only. */
export function findTaxRate(rates: readonly ImportTaxRate[], value: string): ImportTaxRate | null {
  const v = value.trim().toLowerCase();
  const byName = rates.find((r) => r.name.trim().toLowerCase() === v);
  if (byName) return byName;
  const percent = /^(\d+(?:\.\d+)?)\s*%?$/.exec(v);
  if (!percent) return null;
  const n = Number(percent[1]);
  const matches = rates.filter((r) => r.kind === "taxable" && r.rate === n);
  return matches.find((r) => r.cessRate === 0) ?? matches[0] ?? null;
}

export function checkServiceRow(
  line: number,
  values: Readonly<Record<string, string>>,
  rates: readonly ImportTaxRate[],
): CheckedRow {
  const v = (key: string) => cleanCell(values[key]);
  const problems: RowProblem[] = [];
  let taxRateId: string | undefined;
  if (v("taxRate")) {
    const rate = findTaxRate(rates, v("taxRate"));
    if (rate) taxRateId = rate.id;
    else {
      problems.push({
        line,
        column: "Tax rate",
        message: `No active tax rate is called or set at "${v("taxRate")}". Add it under Settings → Tax first.`,
      });
    }
  }
  const category = v("category");
  if (category.length > 60) {
    problems.push({ line, column: "Category", message: "Use up to 60 characters." });
  }
  const parsed = createServiceSchema.safeParse({
    name: v("name"),
    description: v("description"),
    durationMin: v("durationMin"),
    bufferBeforeMin: undefinedIfBlank(v("bufferBeforeMin")),
    bufferAfterMin: undefinedIfBlank(v("bufferAfterMin")),
    price: v("price"),
    sacCode: v("sacCode"),
    isOnlineBookable: parseYesNo(v("isOnlineBookable")),
    taxRateId,
    priceIncludesTax: parseYesNo(v("priceIncludesTax")) ?? null,
  });
  if (!parsed.success)
    problems.push(
      ...problemsFrom("services", line, parsed.error, (key) =>
        key === "taxRateId" ? "taxRate" : String(key),
      ),
    );
  if (!parsed.success || problems.length > 0) return { ready: null, problems };

  const s = parsed.data;
  return {
    ready: {
      line,
      ...(category ? { category } : {}),
      data: defined({
        name: s.name,
        description: s.description,
        duration_min: s.durationMin,
        buffer_before_min: s.bufferBeforeMin,
        buffer_after_min: s.bufferAfterMin,
        price: s.price,
        sac_code: s.sacCode,
        is_online_bookable: s.isOnlineBookable,
        tax_rate_id: s.taxRateId,
        price_includes_tax: s.priceIncludesTax ?? undefined,
      }),
    },
    problems: [],
  };
}

// ── Opening stock (Task 13.3) ──────────────────────────────────────────────

export interface ImportWarehouse {
  id: string;
  code: string;
  name: string;
}

export interface ImportVariant {
  id: string;
  sku: string;
  barcode: string | null;
  /** "Shampoo (200 ml)", for the preview. */
  label: string;
}

/** The warehouses and items a file's rows are matched to, indexed once per file. */
export interface OpeningStockIndex {
  byCode: ReadonlyMap<string, ImportWarehouse>;
  byName: ReadonlyMap<string, readonly ImportWarehouse[]>;
  bySku: ReadonlyMap<string, ImportVariant>;
  byBarcode: ReadonlyMap<string, ImportVariant>;
}

export function indexOpeningStock(
  warehouses: readonly ImportWarehouse[],
  variants: readonly ImportVariant[],
): OpeningStockIndex {
  const byName = new Map<string, ImportWarehouse[]>();
  for (const w of warehouses) {
    const key = w.name.trim().toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), w]);
  }
  return {
    byCode: new Map(warehouses.map((w) => [w.code.toUpperCase(), w])),
    byName,
    bySku: new Map(variants.map((v) => [v.sku.toLowerCase(), v])),
    byBarcode: new Map(variants.filter((v) => v.barcode).map((v) => [v.barcode as string, v])),
  };
}

/** "1,250.5" or "₹ 45" → a number; blank is missing. */
const numberText = (v: unknown) =>
  typeof v === "string" ? v.replace(/[₹,\s]/g, "") || undefined : v;
const decimals = (places: number) => (n: number) =>
  Math.abs(n * 10 ** places - Math.round(n * 10 ** places)) < 1e-6;

/** As the opening-stock form (modules/inventory): above 0, up to 100 crore, 3 decimals. */
const stockQuantity = z.preprocess(
  numberText,
  z.coerce
    .number({ error: "Enter a quantity." })
    .gt(0, { error: "Enter a quantity above 0." })
    .max(1_000_000_000, { error: "Enter at most 1,00,00,00,000." })
    .refine(decimals(3), { error: "Use at most 3 decimals." }),
);
const stockCost = z.preprocess(
  numberText,
  z.coerce
    .number({ error: "Enter the cost." })
    .min(0, { error: "The cost can't be negative." })
    .max(10_000_000, { error: "Enter at most 1,00,00,000." })
    .refine(decimals(2), { error: "Use at most 2 decimals." })
    .optional(),
);

/**
 * One row of an opening-stock file: the warehouse by code or name, the item
 * by SKU or barcode (both must agree), the quantity and the cost. Ready
 * rows carry the ids (warehouse_id, variant_id, quantity, unit_cost) and,
 * for the preview, the warehouse's name and the item's label.
 */
export function checkOpeningStockRow(
  line: number,
  values: Readonly<Record<string, string>>,
  index: OpeningStockIndex,
): CheckedRow {
  const v = (key: string) => cleanCell(values[key]);
  const problems: RowProblem[] = [];
  const problem = (column: string, message: string) => problems.push({ line, column, message });

  let warehouse: ImportWarehouse | undefined;
  const place = v("warehouse");
  if (!place) problem("Warehouse", "Enter the warehouse's code or name.");
  else {
    warehouse = index.byCode.get(place.toUpperCase());
    if (!warehouse) {
      const named = index.byName.get(place.toLowerCase()) ?? [];
      if (named.length === 1) warehouse = named[0];
      else if (named.length > 1) {
        problem("Warehouse", `More than one warehouse is called "${place}"; use its code.`);
      } else {
        problem(
          "Warehouse",
          `No warehouse you can use has the code or name "${place}". Add it under Warehouses first.`,
        );
      }
    }
  }

  let item: ImportVariant | undefined;
  const sku = v("sku");
  const barcode = v("barcode");
  if (!sku && !barcode) problem("SKU", "Enter the item's SKU or barcode.");
  if (sku) {
    item = index.bySku.get(sku.toLowerCase());
    if (!item) problem("SKU", `No item has the SKU "${sku}". Add it under Products first.`);
  }
  if (barcode) {
    const scanned = index.byBarcode.get(barcode);
    if (!scanned) {
      if (!sku) problem("Barcode", `No item has the barcode "${barcode}".`);
      else if (item) problem("Barcode", `The SKU's item doesn't have the barcode "${barcode}".`);
    } else if (!item && !sku) item = scanned;
    else if (item && scanned.id !== item.id) {
      problem("Barcode", `This barcode is ${scanned.label}'s, not the SKU's item.`);
    }
  }

  const quantity = stockQuantity.safeParse(v("quantity"));
  if (!quantity.success)
    problem("Quantity", quantity.error.issues[0]?.message ?? "Enter a quantity.");
  const cost = stockCost.safeParse(v("unitCost"));
  if (!cost.success) problem("Cost each", cost.error.issues[0]?.message ?? "Enter the cost.");

  if (problems.length > 0 || !warehouse || !item || !quantity.success || !cost.success) {
    return { ready: null, problems };
  }
  return {
    ready: {
      line,
      data: defined({
        warehouse_id: warehouse.id,
        variant_id: item.id,
        quantity: quantity.data,
        unit_cost: cost.data,
        warehouse: warehouse.name,
        item: item.label,
      }),
    },
    problems: [],
  };
}

/**
 * The keys a record must not share with another: customers' phone, email,
 * code; services' name; opening stock's item at a warehouse (field "SKU").
 */
export function duplicateKeys(
  entity: ImportEntity,
  row: ReadyRow,
): { field: string; value: string }[] {
  if (entity === "services") {
    return [{ field: "Name", value: String(row.data.name).toLowerCase() }];
  }
  if (entity === "opening_stock") {
    return [
      { field: "SKU", value: `${String(row.data.warehouse_id)}:${String(row.data.variant_id)}` },
    ];
  }
  const keys: { field: string; value: string }[] = [];
  if (row.data.phone_e164) keys.push({ field: "Phone", value: String(row.data.phone_e164) });
  if (row.data.email) keys.push({ field: "Email", value: String(row.data.email).toLowerCase() });
  if (row.data.code) keys.push({ field: "Customer code", value: String(row.data.code) });
  return keys;
}

/** The template: the header, an example row, and notes on each column. */
export function importTemplate(entity: ImportEntity): {
  header: string[];
  example: string[];
  notes: string[][];
} {
  const columns = IMPORT_COLUMNS[entity];
  return {
    header: columns.map((c) => (c.required ? `${c.label} *` : c.label)),
    example: columns.map((c) => c.example),
    notes: [
      ["Column", "Required", "What to write"],
      ...columns.map((c) => [c.label, c.required ? "yes" : "", c.hint]),
      [],
      ["Keep the first row as it is. Up to 1,000 rows per file; blank rows are skipped.", "", ""],
    ],
  };
}

export const fileImportSchema = z.object({ entity: importEntitySchema });
