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
import { RECORDED_PAYMENT_METHODS, namesItsMembership, type PaymentMethod } from "./payments";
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

/** A package as the billing screen needs it: services sold together at one price. */
export interface CataloguePackage {
  id: string;
  name: string;
  price: number;
  /** null: the business default. Applies to all its services. */
  priceIncludesTax: boolean | null;
  items: readonly { serviceId: string; qty: number }[];
}

/** A membership as the billing screen sells it: sessions or a balance, used later. */
export interface CatalogueMembership {
  id: string;
  name: string;
  price: number;
  /** "10 × Facial, valid 365 days" */
  summary: string;
  taxRateId: string | null;
  priceIncludesTax: boolean | null;
}

export type DiscountKind = "amount" | "percent";

/** Values are kept as typed (strings) and parsed when the bill is sent. */
export interface BillLine {
  key: string;
  /** A catalogue service: its price at the branch, tax rate and SAC apply. */
  serviceId: string | null;
  /** A package: billed as one invoice line per service in it. */
  packageId: string | null;
  /** Packages only: who does each of its services, in order (packageUnits). */
  packageStaff: readonly (string | null)[];
  /** A membership being sold to the bill's customer. */
  membershipId: string | null;
  /** With serviceId: paid with sessions of this membership the customer has. */
  customerMembershipId: string | null;
  /** With customerMembershipId: the sessions of the service it has left. */
  sessionsLeft: number;
  /** The service's or package's name, or the custom item's description. */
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

export type BillLinePatch = Partial<
  Omit<
    BillLine,
    "key" | "serviceId" | "packageId" | "membershipId" | "customerMembershipId" | "sessionsLeft"
  >
>;

export type BillAction =
  | { type: "addService"; service: CatalogueService }
  | { type: "addPackage"; package: CataloguePackage }
  | { type: "addMembership"; membership: CatalogueMembership }
  | {
      type: "useSession";
      service: { id: string; name: string };
      membership: { id: string; name: string; left: number };
    }
  | { type: "addCustom"; taxRateId: string | null }
  | { type: "updateLine"; key: string; patch: BillLinePatch }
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
    packageId: null,
    packageStaff: [],
    membershipId: null,
    customerMembershipId: null,
    sessionsLeft: 0,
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

/** One more of the line, when its quantity is a number. */
function oneMore(state: BillState, line: BillLine | undefined): BillState | null {
  const qty = line ? parseAmount(line.qty) : null;
  if (!line || qty === null || !Number.isFinite(qty)) return null;
  return {
    ...state,
    lines: state.lines.map((l) => (l === line ? { ...l, qty: String(qty + 1) } : l)),
  };
}

export function billReducer(state: BillState, action: BillAction): BillState {
  switch (action.type) {
    case "addService": {
      // Tapping a service again adds one more of it (unless the line was changed).
      const same = state.lines.find(
        (l) =>
          l.serviceId === action.service.id &&
          l.customerMembershipId === null &&
          l.staffId === null &&
          l.discount.trim() === "",
      );
      const more = oneMore(state, same);
      if (more) return more;
      const seq = state.seq + 1;
      const line = newLine(seq, { serviceId: action.service.id, description: action.service.name });
      return { ...state, seq, lines: [...state.lines, line] };
    }
    case "addPackage": {
      const { id, name } = action.package;
      const same = state.lines.find(
        (l) => l.packageId === id && l.packageStaff.every((s) => s === null),
      );
      const more = oneMore(state, same);
      if (more) return more;
      const seq = state.seq + 1;
      const line = newLine(seq, { packageId: id, description: name });
      return { ...state, seq, lines: [...state.lines, line] };
    }
    case "addMembership": {
      const { id, name } = action.membership;
      const seq = state.seq + 1;
      const line = newLine(seq, { membershipId: id, description: name });
      return { ...state, seq, lines: [...state.lines, line] };
    }
    case "useSession": {
      const { service, membership } = action;
      const same = state.lines.find(
        (l) => l.customerMembershipId === membership.id && l.serviceId === service.id,
      );
      if (same) return oneMore(state, same) ?? state;
      const seq = state.seq + 1;
      const line = newLine(seq, {
        serviceId: service.id,
        customerMembershipId: membership.id,
        sessionsLeft: membership.left,
        description: `${service.name} (${membership.name})`,
      });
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
    case "set": {
      const next = { ...state, ...action.patch };
      // Sessions belong to the customer who paid for them.
      return next.customer?.id === state.customer?.id
        ? next
        : { ...next, lines: next.lines.filter((l) => l.customerMembershipId === null) };
    }
    case "reset":
      return emptyBill(action.branchId, action.key);
  }
}

const validDiscount = (kind: DiscountKind, value: string) => {
  const n = parseAmount(value);
  return n === null || (Number.isFinite(n) && (kind === "amount" || n <= 100));
};

/** One service of a package, at its share of the package's price. */
export interface PackageUnit {
  serviceId: string;
  name: string;
  taxRateId: string | null;
  unitPrice: number;
}

/**
 * A package's services as they are billed: each on its own (one that is in it
 * twice comes twice), at its share of the package's price, in proportion to
 * their prices at the branch. Shared to the paisa by largest remainder, so
 * they add up to the package's price exactly. Null when the branch can't sell
 * it: a service was removed or isn't offered there. Keep in step with
 * app_private.expand_package_lines.
 */
export function packageUnits(
  pkg: CataloguePackage,
  services: ReadonlyMap<string, CatalogueService>,
  branchId: string,
): PackageUnit[] | null {
  const units: { service: CatalogueService; price: number }[] = [];
  for (const item of pkg.items) {
    const service = services.get(item.serviceId);
    const price = service ? priceAtBranch(service, branchId) : null;
    if (!service || price === null) return null;
    for (let i = 0; i < item.qty; i++) units.push({ service, price });
  }
  if (units.length === 0) return null;

  // BigInt: price × price in paise can pass 2^53.
  const weights = units.map((u) => BigInt(paise(u.price)));
  const sum = (list: bigint[]) => list.reduce((a, b) => a + b, BigInt(0));
  const free = sum(weights) === BigInt(0);
  const shares = free ? weights.map(() => BigInt(1)) : weights;
  const total = sum(shares);
  const price = BigInt(paise(pkg.price));
  const floors = shares.map((w) => (price * w) / total);
  const extra = Number(price - sum(floors));
  const ranked = shares
    .map((w, i) => ({ i, rem: (price * w) % total }))
    .sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  const topped = new Set(ranked.slice(0, extra).map((r) => r.i));
  return units.map(({ service }, i) => ({
    serviceId: service.id,
    name: service.name,
    taxRateId: service.taxRateId,
    unitPrice: (Number(floors[i]) + (topped.has(i) ? 1 : 0)) / 100,
  }));
}

/** Why a package line can't be billed yet, or null. */
export function packageLineProblem(
  line: BillLine,
  units: readonly PackageUnit[] | null | undefined,
): string | null {
  if (units === undefined) return "This package is no longer on sale.";
  if (units === null) return "This package can't be sold at this branch.";
  const qty = parseAmount(line.qty);
  if (qty === null || !Number.isInteger(qty) || qty < 1 || qty > 100) {
    return "Enter a whole number from 1 to 100.";
  }
  return null;
}

/** Why a membership being sold can't be billed yet, or null. */
export function membershipLineProblem(
  line: BillLine,
  membership: CatalogueMembership | undefined,
  hasCustomer: boolean,
): string | null {
  if (!membership) return "This membership is no longer on sale.";
  if (!hasCustomer) return "Choose the customer who is buying it.";
  if (!validDiscount(line.discountKind, line.discount)) return "Check the discount.";
  return null;
}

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
  if (line.customerMembershipId) {
    if (!Number.isInteger(qty)) return "Use whole sessions.";
    if (qty > line.sessionsLeft) {
      return `Only ${line.sessionsLeft} ${line.sessionsLeft === 1 ? "session" : "sessions"} left.`;
    }
  }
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
  packages: ReadonlyMap<string, CataloguePackage> = new Map(),
  memberships: ReadonlyMap<string, CatalogueMembership> = new Map(),
): TaxPreviewBody | null {
  if (billProblem(state)) return null;
  const lines: TaxPreviewBody["lines"] = [];
  for (const line of state.lines) {
    if (line.packageId) {
      const pkg = packages.get(line.packageId);
      const units = pkg && packageUnits(pkg, services, state.branchId);
      if (!pkg || !units || packageLineProblem(line, units)) return null;
      for (const unit of units) {
        lines.push({
          unitPrice: unit.unitPrice,
          qty: parseAmount(line.qty)!,
          discount: 0,
          taxRateId: unit.taxRateId,
          priceIncludesTax: pkg.priceIncludesTax,
        });
      }
      continue;
    }
    const { discount = 0, discountPercent } = lineDiscount(line.discountKind, line.discount);
    if (line.membershipId) {
      const membership = memberships.get(line.membershipId);
      // Priced before the customer is chosen; the screen asks for one to save it.
      if (!membership || membershipLineProblem(line, membership, true)) return null;
      lines.push({
        unitPrice: membership.price,
        qty: 1,
        discount,
        ...(discountPercent === undefined ? {} : { discountPercent }),
        taxRateId: membership.taxRateId,
        priceIncludesTax: membership.priceIncludesTax,
      });
      continue;
    }
    const service = line.serviceId ? services.get(line.serviceId) : undefined;
    if (lineProblem(line, service, state.branchId)) return null;
    lines.push({
      unitPrice: line.customerMembershipId
        ? 0
        : service
          ? priceAtBranch(service, state.branchId)!
          : parseAmount(line.unitPrice)!,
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

/**
 * Each bill line's total from the engine's answer: a package's is the sum of
 * its services'. Undefined while the answer is for another bill.
 */
export function lineTotals(
  lines: readonly BillLine[],
  units: readonly (readonly PackageUnit[] | null | undefined)[],
  results: readonly { total: number }[] | undefined,
): (number | undefined)[] {
  let next = 0;
  return lines.map((line, i) => {
    const count = line.packageId ? (units[i]?.length ?? 0) : 1;
    const part = results?.slice(next, next + count) ?? [];
    next += count;
    if (count === 0 || part.length < count) return undefined;
    return part.reduce((sum, r) => sum + paise(r.total), 0) / 100;
  });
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
    lines: state.lines.map((l) => {
      const qty = parseAmount(l.qty) ?? undefined;
      if (l.packageId) {
        return {
          packageId: l.packageId,
          qty,
          ...(l.packageStaff.some((s) => s !== null) ? { staffIds: [...l.packageStaff] } : {}),
        };
      }
      if (l.membershipId) {
        return {
          membershipId: l.membershipId,
          ...lineDiscount(l.discountKind, l.discount),
          staffId: l.staffId,
        };
      }
      if (l.customerMembershipId) {
        return {
          serviceId: l.serviceId,
          customerMembershipId: l.customerMembershipId,
          qty,
          staffId: l.staffId,
        };
      }
      return {
        ...(l.serviceId
          ? { serviceId: l.serviceId }
          : {
              description: l.description.trim(),
              unitPrice: parseAmount(l.unitPrice) ?? undefined,
              taxRateId: l.taxRateId,
            }),
        qty,
        ...lineDiscount(l.discountKind, l.discount),
        staffId: l.staffId,
      };
    }),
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
    method: z.enum(RECORDED_PAYMENT_METHODS, { error: "Choose how it was paid." }),
    customerMembershipId: z.uuid({ error: "Choose the membership." }).optional(),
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
  .strict()
  .refine(namesItsMembership, {
    error: "Choose the membership it is paid from.",
    path: ["customerMembershipId"],
  });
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
): {
  method: PaymentMethod;
  amount: number;
  reference?: string;
  customerMembershipId?: string;
}[] {
  const given = payments.reduce(
    (sum, p) => sum + (p.amount === undefined ? 0 : paise(p.amount)),
    0,
  );
  const rest = paise(total) - given;
  return payments.flatMap((p) => {
    const amount = p.amount === undefined ? rest / 100 : p.amount;
    if (amount <= 0) return [];
    return [
      {
        method: p.method,
        amount,
        ...(p.reference ? { reference: p.reference } : {}),
        ...(p.customerMembershipId ? { customerMembershipId: p.customerMembershipId } : {}),
      },
    ];
  });
}

/** Cash handed over minus the cash part of the bill; null when not computable. */
export function changeDue(cashGiven: string, cashAmount: number): number | null {
  const given = parseAmount(cashGiven);
  if (given === null || !Number.isFinite(given)) return null;
  return (paise(given) - paise(cashAmount)) / 100;
}
