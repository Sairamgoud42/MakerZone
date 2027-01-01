/**
 * Tax configuration and the GST engine (FR-CORE-05). Rates are read through
 * RLS (every member); writes and the engine go through the database
 * functions. Amounts come back from numeric as numbers with 2 decimals; they
 * are only displayed here, never computed with.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type {
  CalculateTaxInput,
  CreateTaxRateInput,
  TaxRateKind,
  TaxRounding,
  TaxSettingsInput,
  UpdateTaxRateInput,
} from "../tax";

type Client = SupabaseClient<Database>;

const issue = (path: string, message: string) => ({ path, message });
const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const ERRORS: DatabaseErrorOptions = {
  fields: {
    tax_rates_name_length: issue("name", "Enter a name."),
    tax_rates_name_key: issue("name", "There is already a tax rate with this name."),
    tax_rates_rate_range: issue("rate", "Use 0–100% (cess 0–400%)."),
    tax_rates_kind_rate: issue("rate", "Taxable rates are above 0%; the other kinds are 0%."),
    tenant_settings_tax_rounding_check: issue("taxRounding", "Choose per line or per invoice."),
  },
  codes: {
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: sentence(e.message), cause: e }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    // Services and products (Task 13.1) still use the rate.
    MZ018: (e) => {
      const count = (key: string) =>
        Number(new RegExp(`"${key}"\\s*:\\s*(\\d+)`).exec(e.details ?? "")?.[1] ?? 0);
      const services = count("services");
      const products = count("products");
      const users = [
        services > 0 ? `${services} ${services === 1 ? "service" : "services"}` : null,
        products > 0 ? `${products} ${products === 1 ? "product" : "products"}` : null,
      ].filter(Boolean);
      return new AppError("CONFLICT", {
        message:
          users.length > 0
            ? `${users.join(" and ")} ${services + products === 1 ? "uses" : "use"} this rate. Give ${services + products === 1 ? "it" : "them"} another rate first.`
            : "Services or products still use this rate. Give them another rate first.",
        cause: e,
      });
    },
  },
};

const taxError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

// ── Rates ──────────────────────────────────────────────────────────────────

export interface TaxRate {
  id: string;
  name: string;
  rate: number;
  cessRate: number;
  kind: TaxRateKind;
  isActive: boolean;
}

/** Active rates first, then by rate and name. */
export async function listTaxRates(
  client: Client,
  tenantId: string,
  { includeInactive = false }: { includeInactive?: boolean } = {},
): Promise<TaxRate[]> {
  let query = client
    .from("tax_rates")
    .select("id, name, rate, cess_rate, kind, is_active")
    .eq("tenant_id", tenantId);
  if (!includeInactive) query = query.eq("is_active", true);
  const { data, error } = await query
    .order("is_active", { ascending: false })
    .order("rate")
    .order("name");
  if (error) throw taxError(error);
  return (data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    rate: Number(r.rate),
    cessRate: Number(r.cess_rate),
    kind: r.kind as TaxRateKind,
    isActive: r.is_active,
  }));
}

export async function createTaxRate(
  client: Client,
  tenantId: string,
  input: CreateTaxRateInput,
): Promise<string> {
  const { data, error } = await client.rpc("create_tax_rate", {
    p_tenant_id: tenantId,
    p_data: { name: input.name, rate: input.rate, cess_rate: input.cessRate, kind: input.kind },
  });
  if (error) throw taxError(error);
  return data;
}

export async function updateTaxRate(
  client: Client,
  taxRateId: string,
  input: UpdateTaxRateInput,
): Promise<void> {
  const changes: Record<string, unknown> = { name: input.name, is_active: input.isActive };
  const { error } = await client.rpc("update_tax_rate", {
    p_tax_rate_id: taxRateId,
    p_changes: Object.fromEntries(
      Object.entries(changes).filter(([, v]) => v !== undefined),
    ) as Json,
  });
  if (error) throw taxError(error);
}

// ── Settings ───────────────────────────────────────────────────────────────

export interface TaxSettings {
  taxMode: "exclusive" | "inclusive";
  taxRounding: TaxRounding;
  roundOffTotal: boolean;
}

export async function getTaxSettings(client: Client, tenantId: string): Promise<TaxSettings> {
  const { data, error } = await client
    .from("tenant_settings")
    .select("tax_mode, tax_rounding, round_off_total")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw taxError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Business not found." });
  return {
    taxMode: data.tax_mode === "inclusive" ? "inclusive" : "exclusive",
    taxRounding: data.tax_rounding === "invoice" ? "invoice" : "line",
    roundOffTotal: data.round_off_total,
  };
}

export async function updateTaxSettings(
  client: Client,
  tenantId: string,
  input: TaxSettingsInput,
): Promise<void> {
  const changes: Record<string, unknown> = {
    tax_mode: input.taxMode,
    tax_rounding: input.taxRounding,
    round_off_total: input.roundOffTotal,
  };
  const { error } = await client.rpc("update_tax_settings", {
    p_tenant_id: tenantId,
    p_changes: Object.fromEntries(
      Object.entries(changes).filter(([, v]) => v !== undefined),
    ) as Json,
  });
  if (error) throw taxError(error);
}

// ── The engine ─────────────────────────────────────────────────────────────

const money = z.union([z.number(), z.string()]).transform(Number);

const resultSchema = z.object({
  doc_type: z.enum(["tax_invoice", "bill_of_supply"]),
  supply: z.enum(["intra", "inter"]).nullable(),
  place_of_supply: z.string().nullable(),
  rounding: z.enum(["line", "invoice"]),
  lines: z.array(
    z.object({
      index: z.number(),
      unit_price: money,
      qty: money,
      gross: money,
      discount: money,
      taxable: money,
      tax_rate_id: z.string().nullable(),
      rate: money,
      cess_rate: money,
      price_includes_tax: z.boolean(),
      cgst: money,
      sgst: money,
      igst: money,
      cess: money,
      total: money,
    }),
  ),
  gross_total: money,
  invoice_discount: money,
  discount_percent: money,
  subtotal: money,
  discount_total: money,
  cgst_total: money,
  sgst_total: money,
  igst_total: money,
  cess_total: money,
  tax_total: money,
  total: money,
  round_off: money,
  grand_total: money,
  breakup: z.array(
    z.object({
      rate: money,
      cess_rate: money,
      taxable: money,
      cgst: money,
      sgst: money,
      igst: money,
      cess: money,
    }),
  ),
});

export interface TaxLineResult {
  index: number;
  unitPrice: number;
  qty: number;
  gross: number;
  discount: number;
  taxable: number;
  taxRateId: string | null;
  rate: number;
  cessRate: number;
  priceIncludesTax: boolean;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  total: number;
}

export interface TaxResult {
  docType: "tax_invoice" | "bill_of_supply";
  supply: "intra" | "inter" | null;
  placeOfSupply: string | null;
  rounding: TaxRounding;
  lines: TaxLineResult[];
  /** Before any discount. */
  grossTotal: number;
  /** The bill-level part of discountTotal (shared over the lines). */
  invoiceDiscount: number;
  /** discountTotal as a percentage of grossTotal: what approval is judged on. */
  discountPercent: number;
  subtotal: number;
  discountTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  cessTotal: number;
  taxTotal: number;
  total: number;
  roundOff: number;
  grandTotal: number;
  breakup: {
    rate: number;
    cessRate: number;
    taxable: number;
    cgst: number;
    sgst: number;
    igst: number;
    cess: number;
  }[];
}

/** The engine's answer for these lines at this branch (and place of supply). */
export async function calculateTax(
  client: Client,
  tenantId: string,
  input: CalculateTaxInput,
): Promise<TaxResult> {
  const { data, error } = await client.rpc("calculate_tax", {
    p_tenant_id: tenantId,
    p_branch_id: input.branchId,
    p_place_of_supply: input.placeOfSupply ?? undefined,
    p_lines: input.lines.map((l) =>
      l.discountPercent === undefined
        ? {
            unit_price: l.unitPrice,
            qty: l.qty,
            discount: l.discount,
            tax_rate_id: l.taxRateId,
            price_includes_tax: l.priceIncludesTax,
          }
        : {
            unit_price: l.unitPrice,
            qty: l.qty,
            discount_percent: l.discountPercent,
            tax_rate_id: l.taxRateId,
            price_includes_tax: l.priceIncludesTax,
          },
    ),
    p_discount: input.discount,
  });
  if (error) throw taxError(error);
  const parsed = resultSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("calculate_tax returned an unexpected shape"),
    });
  }
  const r = parsed.data;
  return {
    docType: r.doc_type,
    supply: r.supply,
    placeOfSupply: r.place_of_supply,
    rounding: r.rounding,
    lines: r.lines.map((l) => ({
      index: l.index,
      unitPrice: l.unit_price,
      qty: l.qty,
      gross: l.gross,
      discount: l.discount,
      taxable: l.taxable,
      taxRateId: l.tax_rate_id,
      rate: l.rate,
      cessRate: l.cess_rate,
      priceIncludesTax: l.price_includes_tax,
      cgst: l.cgst,
      sgst: l.sgst,
      igst: l.igst,
      cess: l.cess,
      total: l.total,
    })),
    grossTotal: r.gross_total,
    invoiceDiscount: r.invoice_discount,
    discountPercent: r.discount_percent,
    subtotal: r.subtotal,
    discountTotal: r.discount_total,
    cgstTotal: r.cgst_total,
    sgstTotal: r.sgst_total,
    igstTotal: r.igst_total,
    cessTotal: r.cess_total,
    taxTotal: r.tax_total,
    total: r.total,
    roundOff: r.round_off,
    grandTotal: r.grand_total,
    breakup: r.breakup.map((b) => ({
      rate: b.rate,
      cessRate: b.cess_rate,
      taxable: b.taxable,
      cgst: b.cgst,
      sgst: b.sgst,
      igst: b.igst,
      cess: b.cess,
    })),
  };
}
