/**
 * Staff commissions (Task 11.3). Rules are read through RLS
 * (salon.commission.view, scope all) and written only by
 * create_commission_rule / update_commission_rule / delete_commission_rule
 * (salon.commission.manage, all branches; audited). What was earned is written
 * by the database when a bill becomes, or stops being, paid, and read by
 * report_commissions, which shows only the branches and people the caller may
 * see. exportCommissions() downloads it, after record_commission_export checks
 * salon.commission.export and audits it.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import type { Download } from "@/lib/http";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import {
  CONTENT_TYPES,
  toCsv,
  toXlsx,
  type SpreadsheetFormat,
  type XlsxSheet,
} from "@/services/spreadsheets";
import type { Database, Json } from "@/types/database";

import {
  COMMISSION_LINES_EXPORTED,
  COMMISSION_RATE_TYPES,
  COMMISSION_TARGETS,
  type CommissionQuery,
  type CommissionReport,
  type CommissionRule,
  type CommissionRuleInput,
  type UpdateCommissionRuleInput,
} from "../commissions";

type Client = SupabaseClient<Database>;

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const FIELDS: Record<string, string> = {
  staff_id: "staffId",
  applies_to: "appliesTo",
  category_id: "categoryId",
  service_id: "serviceId",
  rate_type: "rateType",
  rate: "rate",
  from: "from",
  to: "to",
};

const ERRORS: DatabaseErrorOptions = {
  fields: {
    commission_rules_target_key: {
      path: "appliesTo",
      message: "There is already a rule for this. Change its rate instead.",
    },
  },
  codes: {
    // "rate: enter 0 or more" → the field, and the rest as a sentence.
    "22023": (e) => {
      const [, key, text] = /^(?:([a-z_]+): )?(.*)$/.exec(e.message)!;
      const path = key ? FIELDS[key] : undefined;
      const message = sentence(path ? text : e.message);
      return new AppError("VALIDATION_FAILED", {
        message,
        ...(path ? { details: { issues: [{ path, message }] } } : {}),
        cause: e,
      });
    },
    P0002: (e) => new AppError("NOT_FOUND", { message: "Commission rule not found.", cause: e }),
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: /all branches/.test(e.message)
          ? "Only people who manage every branch can change commission rules."
          : /that branch/.test(e.message)
            ? "You can't see commissions for that branch."
            : undefined,
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};

const commissionError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

// ── Rules ────────────────────────────────────────────────────────────────────

const COLUMNS = "id, staff_id, applies_to, category_id, service_id, rate_type, rate";

const ruleSchema = z.object({
  id: z.string(),
  staff_id: z.string().nullable(),
  applies_to: z.enum(COMMISSION_TARGETS),
  category_id: z.string().nullable(),
  service_id: z.string().nullable(),
  rate_type: z.enum(COMMISSION_RATE_TYPES),
  // numeric arrives as a number or a string depending on the driver.
  rate: z.coerce.number(),
});

function toRule(row: unknown): CommissionRule {
  const r = ruleSchema.parse(row);
  return {
    id: r.id,
    staffId: r.staff_id,
    appliesTo: r.applies_to,
    categoryId: r.category_id,
    serviceId: r.service_id,
    rateType: r.rate_type,
    rate: r.rate,
  };
}

/** Every rule, oldest first. */
export async function listCommissionRules(
  client: Client,
  tenantId: string,
): Promise<CommissionRule[]> {
  const { data, error } = await client
    .from("commission_rules")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .order("created_at")
    .order("id")
    .limit(1000);
  if (error) throw commissionError(error);
  return (data ?? []).map(toRule);
}

/** NOT_FOUND for a missing or invisible rule. */
export async function getCommissionRule(
  client: Client,
  tenantId: string,
  id: string,
): Promise<CommissionRule> {
  const { data, error } = await client
    .from("commission_rules")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw commissionError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Commission rule not found." });
  return toRule(data);
}

/** The category or service only where the rule is for one. */
export async function createCommissionRule(
  client: Client,
  tenantId: string,
  input: CommissionRuleInput,
): Promise<CommissionRule> {
  const { data: id, error } = await client.rpc("create_commission_rule", {
    p_tenant_id: tenantId,
    p_data: {
      staff_id: input.staffId ?? null,
      applies_to: input.appliesTo,
      category_id: input.appliesTo === "category" ? (input.categoryId ?? null) : null,
      service_id: input.appliesTo === "service" ? (input.serviceId ?? null) : null,
      rate_type: input.rateType,
      rate: input.rate,
    },
  });
  if (error) throw commissionError(error);
  return getCommissionRule(client, tenantId, id);
}

export async function updateCommissionRule(
  client: Client,
  tenantId: string,
  id: string,
  input: UpdateCommissionRuleInput,
): Promise<CommissionRule> {
  await getCommissionRule(client, tenantId, id);
  const changes: Record<string, Json> = {};
  if (input.rateType !== undefined) changes.rate_type = input.rateType;
  if (input.rate !== undefined) changes.rate = input.rate;
  const { error } = await client.rpc("update_commission_rule", {
    p_rule_id: id,
    p_changes: changes,
  });
  if (error) throw commissionError(error);
  return getCommissionRule(client, tenantId, id);
}

/** For good; what was already earned by it stays. */
export async function deleteCommissionRule(
  client: Client,
  tenantId: string,
  id: string,
): Promise<void> {
  await getCommissionRule(client, tenantId, id);
  const { error } = await client.rpc("delete_commission_rule", { p_rule_id: id });
  if (error) throw commissionError(error);
}

// ── The report ───────────────────────────────────────────────────────────────

const totals = {
  items: z.number(),
  base: z.number(),
  earned: z.number(),
  reversed: z.number(),
  amount: z.number(),
};

const reportSchema = z.object({
  from: z.string(),
  to: z.string(),
  rows: z.array(
    z.object({ staff_id: z.string(), name: z.string(), is_active: z.boolean(), ...totals }),
  ),
  totals: z.object(totals),
  lines: z.array(
    z.object({
      id: z.string(),
      date: z.string(),
      entry: z.enum(["earned", "reversed"]),
      staff_id: z.string(),
      name: z.string(),
      invoice_id: z.string(),
      invoice_number: z.string(),
      description: z.string(),
      qty: z.number(),
      base: z.number(),
      rate_type: z.enum(COMMISSION_RATE_TYPES),
      rate: z.number(),
      amount: z.number(),
    }),
  ),
});

/** What staff earned on the dates, and the newest `lines` lines behind it. */
export async function getCommissionReport(
  client: Client,
  tenantId: string,
  query: CommissionQuery,
  options: { lines?: number } = {},
): Promise<CommissionReport> {
  const { data, error } = await client.rpc("report_commissions", {
    p_tenant_id: tenantId,
    p_from: query.from,
    p_to: query.to,
    p_branch_id: query.branchId,
    p_staff_id: query.staffId,
    p_limit: options.lines ?? 0,
  });
  if (error) throw commissionError(error);
  const parsed = reportSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("report_commissions returned an unexpected shape", { cause: parsed.error }),
    });
  }
  const r = parsed.data;
  return {
    from: r.from,
    to: r.to,
    rows: r.rows.map(({ staff_id, is_active, ...row }) => ({
      staffId: staff_id,
      isActive: is_active,
      ...row,
    })),
    totals: r.totals,
    lines: r.lines.map(({ staff_id, invoice_id, invoice_number, rate_type, ...line }) => ({
      staffId: staff_id,
      invoiceId: invoice_id,
      invoiceNumber: invoice_number,
      rateType: rate_type,
      ...line,
    })),
  };
}

const sheet = (name: string, header: string[], rows: XlsxSheet["rows"]): XlsxSheet => ({
  name,
  rows: [header, ...rows],
  widths: header.map((h, i) => (i === 0 ? 24 : Math.max(12, h.length + 4))),
  header: true,
});

/** The totals first (a CSV holds only that one), then the lines behind them. */
export function commissionSheets(report: CommissionReport): XlsxSheet[] {
  const t = report.totals;
  return [
    sheet(
      "Commissions",
      ["Staff", "Items", "Sales before GST", "Earned", "Taken back", "Commission"],
      [
        ...report.rows.map((r) => [
          r.isActive ? r.name : `${r.name} (inactive)`,
          r.items,
          r.base,
          r.earned,
          r.reversed,
          r.amount,
        ]),
        ["Total", t.items, t.base, t.earned, t.reversed, t.amount],
      ],
    ),
    sheet(
      "Lines",
      ["Staff", "Date", "Invoice", "Item", "Quantity", "Before GST", "Rate", "Commission"],
      report.lines.map((l) => [
        l.name,
        l.date,
        l.invoiceNumber,
        l.description,
        l.qty,
        l.base,
        l.rateType === "percent" ? `${l.rate}%` : `${l.rate} each`,
        l.amount,
      ]),
    ),
  ];
}

/** The report as a file: both sheets in Excel, the totals in CSV. Audited. */
export async function exportCommissions(
  client: Client,
  tenantId: string,
  query: CommissionQuery,
  format: SpreadsheetFormat,
): Promise<Download> {
  const report = await getCommissionReport(client, tenantId, query, {
    lines: format === "xlsx" ? COMMISSION_LINES_EXPORTED : 0,
  });
  const sheets = commissionSheets(report);
  const { error } = await client.rpc("record_commission_export", {
    p_tenant_id: tenantId,
    p_format: format,
    p_from: query.from,
    p_to: query.to,
    p_rows: report.rows.length,
    p_branch_id: query.branchId,
    p_staff_id: query.staffId,
  });
  if (error) throw commissionError(error);
  const fileName = `commissions-${query.from}-to-${query.to}.${format}`;
  return format === "csv"
    ? { fileName, contentType: CONTENT_TYPES.csv, body: toCsv(sheets[0].rows) }
    : { fileName, contentType: CONTENT_TYPES.xlsx, body: await toXlsx(sheets) };
}
