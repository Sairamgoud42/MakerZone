/**
 * The billing screen (Task 6.10): a bill being built at the counter, and how
 * it becomes the GST engine preview (POST /api/v1/tax/calculate) and the bill
 * itself (create_invoice, then record_payments). Client-safe and pure: the
 * screen keeps a BillState in a reducer. Amounts are always computed by the
 * database; nothing here does tax maths.
 */
import { z } from "zod";

import { priceAtBranch, type BranchException } from "./catalog";
import { GSTIN_PATTERN, createInvoiceSchema } from "./invoices";
import { PAYMENT_METHODS, type PaymentMethod } from "./payments";
import type { calculateTaxSchema } from "./tax";

/** A service as the billing screen needs it (its price depends on the branch). */
export interface CatalogueService {
  id: string;
  name: string;
  categoryId: string | null;
  price: number;
  taxRateId: string | null;
  priceIncludesTax: boolean | null;
  branches: readonly BranchException[];
}

export type DiscountKind = "amount" | "percent";

/** Values are kept as typed (strings) and parsed when the bill is sent. */
export interface BillLine {
  key: string;
  /** A catalogue service: its price at the branch, tax rate and SAC apply. */
  serviceId: string | null;
  /** The service's name, or the custom item's description. */
  description: string;
  qty: string;
  /** Custom items only: services are priced by the catalogue. */
  unitPrice: string;
  /** Custom items only. */
  taxRateId: string | null;
  staffId: string | null;
  discountKind: DiscountKind;
  discount: string;
}

export interface BillCustomer {
  id: string;
  name: string;
  phone: string | null;
}

export interface BillState {
  branchId: string;
  customer: BillCustomer | null;
  /** Without a customer: an optional name and phone printed on the bill. */
  walkIn: { name: string; phone: string };
  buyerGstin: string;
  placeOfSupply: string;
  lines: BillLine[];
  discountKind: DiscountKind;
  discount: string;
  approvalCode: string;
  notes: string;
  /**
   * Becomes the idempotency key, so a bill sent twice is created once. The
   * screen sets it when the bill is first sent (empty until then).
   */
  key: string;
  /** For line keys. */
  seq: number;
}

export type BillAction =
  | { type: "addService"; service: CatalogueService }
  | { type: "addCustom"; taxRateId: string | null }
  | { type: "updateLine"; key: string; patch: Partial<Omit<BillLine, "key" | "serviceId">> }
  | { type: "removeLine"; key: string }
  | { type: "set"; patch: Partial<Omit<BillState, "lines" | "key" | "seq">> }
  | { type: "reset"; branchId: string; key: string };

export function emptyBill(branchId: string, key: string): BillState {
  return {
    branchId,
    customer: null,
    walkIn: { name: "", phone: "" },
    buyerGstin: "",
    placeOfSupply: "",
    lines: [],
    discountKind: "percent",
    discount: "",
    approvalCode: "",
    notes: "",
    key,
    seq: 0,
  };
}

function newLine(seq: number, fields: Partial<BillLine>): BillLine {
  return {
    key: `line-${seq}`,
    serviceId: null,
    description: "",
    qty: "1",
    unitPrice: "",
    taxRateId: null,
    staffId: null,
    discountKind: "percent",
    discount: "",
    ...fields,
  };
}

/** "1,299.50" → 1299.5; blank → null; anything else → NaN. */
export function parseAmount(value: string): number | null {
  const text = value.trim().replace(/,/g, "");
  if (text === "") return null;
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
}

export function billReducer(state: BillState, action: BillAction): BillState {
  switch (action.type) {
    case "addService": {
      // Tapping a service again adds one more of it (unless the line was changed).
      const same = state.lines.find(
        (l) => l.serviceId === action.service.id && l.staffId === null && l.discount.trim() === "",
      );
      const qty = same ? parseAmount(same.qty) : null;
      if (same && qty !== null && Number.isFinite(qty)) {
        return {
          ...state,
          lines: state.lines.map((l) => (l === same ? { ...l, qty: String(qty + 1) } : l)),
        };
      }
      const seq = state.seq + 1;
      const line = newLine(seq, { serviceId: action.service.id, description: action.service.name });
      return { ...state, seq, lines: [...state.lines, line] };
    }
    case "addCustom": {
      const seq = state.seq + 1;
      return {
        ...state,
        seq,
        lines: [...state.lines, newLine(seq, { taxRateId: action.taxRateId })],
      };
    }
    case "updateLine":
      return {
        ...state,
        lines: state.lines.map((l) => (l.key === action.key ? { ...l, ...action.patch } : l)),
      };
    case "removeLine":
      return { ...state, lines: state.lines.filter((l) => l.key !== action.key) };
    case "set":
      return { ...state, ...action.patch };
    case "reset":
      return emptyBill(action.branchId, action.key);
  }
}

const validDiscount = (kind: DiscountKind, value: string) => {
  const n = parseAmount(value);
  return n === null || (Number.isFinite(n) && (kind === "amount" || n <= 100));
};

/** Why a line can't be billed yet, or null. */
export function lineProblem(
  line: BillLine,
  service: CatalogueService | undefined,
  branchId: string,
): string | null {
  if (line.serviceId) {
    if (!service) return "This service is no longer in the catalogue.";
    if (priceAtBranch(service, branchId) === null) return "Not offered at this branch.";
  } else {
    if (!line.description.trim()) return "Describe the item.";
    const price = parseAmount(line.unitPrice);
    if (price === null || !Number.isFinite(price)) return "Enter the price.";
  }
  const qty = parseAmount(line.qty);
  if (qty === null || !Number.isFinite(qty) || qty <= 0) return "Enter a quantity.";
  if (!validDiscount(line.discountKind, line.discount)) return "Check the discount.";
  return null;
}

/** Why the bill as a whole can't be sent yet, or null. */
export function billProblem(state: BillState): string | null {
  if (state.lines.length === 0) return "Add a service or an item.";
  if (!validDiscount(state.discountKind, state.discount)) return "Check the bill discount.";
  const gstin = state.buyerGstin.trim().toUpperCase();
  if (gstin && !GSTIN_PATTERN.test(gstin)) return "Enter a valid 15-character GSTIN.";
  return null;
}

/** As create_invoice decides it: the chosen state, else the buyer's GSTIN, else the branch's. */
export function placeOfSupplyOf(state: BillState): string | null {
  if (state.placeOfSupply) return state.placeOfSupply;
  const gstin = state.buyerGstin.trim().toUpperCase();
  return GSTIN_PATTERN.test(gstin) ? gstin.slice(0, 2) : null;
}

function lineDiscount(
  kind: DiscountKind,
  value: string,
): { discount?: number; discountPercent?: number } {
  const n = parseAmount(value);
  if (n === null || n === 0) return {};
  return kind === "percent" ? { discountPercent: n } : { discount: n };
}

function billDiscount(state: BillState) {
  const n = parseAmount(state.discount);
  if (n === null || n === 0) return {};
  return { discount: state.discountKind === "percent" ? { percent: n } : { amount: n } };
}

export type TaxPreviewBody = z.input<typeof calculateTaxSchema>;

/**
 * The engine preview for the bill: each line resolved the way create_invoice
 * resolves it (a service's branch price, tax rate and price basis). Null
 * while the bill has a problem.
 */
export function previewBody(
  state: BillState,
  services: ReadonlyMap<string, CatalogueService>,
): TaxPreviewBody | null {
  if (billProblem(state)) return null;
  const lines: TaxPreviewBody["lines"] = [];
  for (const line of state.lines) {
    const service = line.serviceId ? services.get(line.serviceId) : undefined;
    if (lineProblem(line, service, state.branchId)) return null;
    const { discount = 0, discountPercent } = lineDiscount(line.discountKind, line.discount);
    lines.push({
      unitPrice: service ? priceAtBranch(service, state.branchId)! : parseAmount(line.unitPrice)!,
      qty: parseAmount(line.qty)!,
      discount,
      ...(discountPercent === undefined ? {} : { discountPercent }),
      taxRateId: service ? service.taxRateId : line.taxRateId,
      priceIncludesTax: service ? service.priceIncludesTax : null,
    });
  }
  return {
    branchId: state.branchId,
    placeOfSupply: placeOfSupplyOf(state),
    lines,
    ...billDiscount(state),
  };
}

export type InvoiceBody = z.input<typeof createInvoiceSchema>;

/** create_invoice's input. Services send only what the cashier chose. */
export function invoiceBody(state: BillState): InvoiceBody {
  const walkIn = {
    name: state.walkIn.name.trim() || undefined,
    phone: state.walkIn.phone.trim() || undefined,
  };
  const text = (value: string) => value.trim() || undefined;
  return {
    branchId: state.branchId,
    ...(state.customer
      ? { customerId: state.customer.id }
      : walkIn.name || walkIn.phone
        ? { billTo: walkIn }
        : {}),
    buyerGstin: text(state.buyerGstin.toUpperCase()),
    placeOfSupply: text(state.placeOfSupply),
    notes: text(state.notes),
    idempotencyKey: `pos-${state.key}`,
    ...billDiscount(state),
    discountApprovalCode: text(state.approvalCode),
    lines: state.lines.map((l) => ({
      ...(l.serviceId
        ? { serviceId: l.serviceId }
        : {
            description: l.description.trim(),
            unitPrice: parseAmount(l.unitPrice) ?? undefined,
            taxRateId: l.taxRateId,
          }),
      qty: parseAmount(l.qty) ?? undefined,
      ...lineDiscount(l.discountKind, l.discount),
      staffId: l.staffId,
    })),
  };
}

/** Over the limit and the cashier can't approve: the bill needs an approval code. */
export function needsApprovalCode(
  discountPercent: number,
  limit: number | null,
  canApprove: boolean,
): boolean {
  return !canApprove && limit !== null && discountPercent > limit;
}

// ── Payment at the counter ─────────────────────────────────────────────────

const blankText = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const blankNumber = (v: unknown) =>
  typeof v === "string" ? v.trim().replace(/,/g, "") || undefined : v;

/** A payment taken with the bill. No amount: whatever is left of the total. */
export const checkoutPaymentSchema = z
  .object({
    method: z.enum(PAYMENT_METHODS, { error: "Choose how it was paid." }),
    amount: z.preprocess(
      blankNumber,
      z.coerce
        .number({ error: "Enter the amount." })
        .gt(0, { error: "Enter an amount above 0." })
        .max(10_000_000)
        .optional(),
    ),
    reference: z.preprocess(blankText, z.string().trim().max(100).optional()),
  })
  .strict();
export type CheckoutPaymentInput = z.infer<typeof checkoutPaymentSchema>;

/** The billing screen's Server Action: the bill, and what was paid with it. */
export const createBillSchema = z
  .object({
    invoice: createInvoiceSchema,
    payments: z
      .array(checkoutPaymentSchema)
      .max(10, { error: "Split a payment into at most 10 parts." })
      .default([]),
  })
  .strict()
  .refine((b) => b.payments.filter((p) => p.amount === undefined).length <= 1, {
    error: "Leave the amount blank on one payment at most.",
    path: ["payments"],
  });
export type CreateBillInput = z.infer<typeof createBillSchema>;

const paise = (n: number) => Math.round(n * 100);

/**
 * The payments to record once the total is known: amounts as given, and the
 * one without an amount gets the rest (left out when nothing is left).
 * Computed from the total, not the balance, so a retried bill sends exactly
 * the same payments again (record_payments then returns the first batch).
 */
export function resolvePayments(
  total: number,
  payments: readonly CheckoutPaymentInput[],
): { method: PaymentMethod; amount: number; reference?: string }[] {
  const given = payments.reduce(
    (sum, p) => sum + (p.amount === undefined ? 0 : paise(p.amount)),
    0,
  );
  const rest = paise(total) - given;
  return payments.flatMap((p) => {
    const amount = p.amount === undefined ? rest / 100 : p.amount;
    if (amount <= 0) return [];
    return [{ method: p.method, amount, ...(p.reference ? { reference: p.reference } : {}) }];
  });
}

/** Cash handed over minus the cash part of the bill; null when not computable. */
export function changeDue(cashGiven: string, cashAmount: number): number | null {
  const given = parseAmount(cashGiven);
  if (given === null || !Number.isFinite(given)) return null;
  return (paise(given) - paise(cashAmount)) / 100;
}
