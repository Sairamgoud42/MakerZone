import { describe, expect, it } from "vitest";

import {
  billProblem,
  billReducer,
  changeDue,
  createBillSchema,
  emptyBill,
  invoiceBody,
  lineProblem,
  needsApprovalCode,
  parseAmount,
  placeOfSupplyOf,
  previewBody,
  resolvePayments,
  type BillState,
  type CatalogueService,
} from "./billing";

const MAIN = "0f8fad5b-d9cb-469f-a165-70867728950e";
const NORTH = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const RATE = "6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b";

const haircut: CatalogueService = {
  id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  name: "Haircut",
  categoryId: null,
  price: 500,
  taxRateId: RATE,
  priceIncludesTax: null,
  // Dearer at North; not offered at a third branch.
  branches: [
    { branchId: NORTH, isOffered: true, price: 600 },
    { branchId: "a0000000-0000-4000-8000-000000000000", isOffered: false, price: null },
  ],
};
const services = new Map([[haircut.id, haircut]]);

const start = () => emptyBill(MAIN, "k-1");
const run = (state: BillState, ...actions: Parameters<typeof billReducer>[1][]) =>
  actions.reduce(billReducer, state);

describe("parseAmount", () => {
  it("reads what a cashier types", () => {
    expect(parseAmount("1,299.50")).toBe(1299.5);
    expect(parseAmount(" 2 ")).toBe(2);
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("-5")).toBeNaN();
    expect(parseAmount("1e3")).toBeNaN();
  });
});

describe("billReducer", () => {
  it("adds a service, and one more of it on a second tap", () => {
    const bill = run(
      start(),
      { type: "addService", service: haircut },
      { type: "addService", service: haircut },
    );
    expect(bill.lines).toEqual([
      expect.objectContaining({
        key: "line-1",
        serviceId: haircut.id,
        description: "Haircut",
        qty: "2",
      }),
    ]);
  });

  it("starts a new line once the first was changed (staff or discount)", () => {
    const bill = run(
      start(),
      { type: "addService", service: haircut },
      { type: "updateLine", key: "line-1", patch: { staffId: "s-1" } },
      { type: "addService", service: haircut },
    );
    expect(bill.lines.map((l) => [l.key, l.qty, l.staffId])).toEqual([
      ["line-1", "1", "s-1"],
      ["line-2", "1", null],
    ]);
  });

  it("adds custom items, removes lines and starts over", () => {
    let bill = run(
      start(),
      { type: "addCustom", taxRateId: RATE },
      { type: "addCustom", taxRateId: null },
    );
    expect(bill.lines.map((l) => [l.key, l.serviceId, l.taxRateId])).toEqual([
      ["line-1", null, RATE],
      ["line-2", null, null],
    ]);
    bill = run(bill, { type: "removeLine", key: "line-1" }, { type: "set", patch: { notes: "x" } });
    expect(bill.lines.map((l) => l.key)).toEqual(["line-2"]);
    expect(bill.notes).toBe("x");
    expect(run(bill, { type: "reset", branchId: NORTH, key: "k-2" })).toEqual(
      emptyBill(NORTH, "k-2"),
    );
  });
});

describe("problems", () => {
  const line = (patch = {}) => ({
    ...run(start(), { type: "addCustom", taxRateId: null }).lines[0],
    ...patch,
  });

  it("explains what a line still needs", () => {
    expect(lineProblem(line(), undefined, MAIN)).toBe("Describe the item.");
    expect(lineProblem(line({ description: "Oil" }), undefined, MAIN)).toBe("Enter the price.");
    expect(
      lineProblem(line({ description: "Oil", unitPrice: "200", qty: "0" }), undefined, MAIN),
    ).toBe("Enter a quantity.");
    expect(
      lineProblem(
        line({ description: "Oil", unitPrice: "200", discountKind: "percent", discount: "120" }),
        undefined,
        MAIN,
      ),
    ).toBe("Check the discount.");
    expect(lineProblem(line({ description: "Oil", unitPrice: "200" }), undefined, MAIN)).toBeNull();

    const service = { ...line(), serviceId: haircut.id, description: "Haircut" };
    expect(lineProblem(service, haircut, "a0000000-0000-4000-8000-000000000000")).toBe(
      "Not offered at this branch.",
    );
    expect(lineProblem(service, undefined, MAIN)).toBe(
      "This service is no longer in the catalogue.",
    );
  });

  it("checks the bill as a whole", () => {
    expect(billProblem(start())).toBe("Add a service or an item.");
    const bill = run(start(), { type: "addService", service: haircut });
    expect(billProblem({ ...bill, buyerGstin: "29ABC" })).toBe("Enter a valid 15-character GSTIN.");
    expect(billProblem({ ...bill, discount: "abc" })).toBe("Check the bill discount.");
    expect(billProblem(bill)).toBeNull();
  });
});

describe("placeOfSupplyOf", () => {
  it("follows create_invoice: chosen state, else the GSTIN's, else the branch's", () => {
    expect(placeOfSupplyOf(start())).toBeNull();
    expect(placeOfSupplyOf({ ...start(), buyerGstin: "27abcde1234f1z5" })).toBe("27");
    expect(
      placeOfSupplyOf({ ...start(), buyerGstin: "27ABCDE1234F1Z5", placeOfSupply: "29" }),
    ).toBe("29");
  });
});

describe("previewBody", () => {
  it("resolves services at the branch the way create_invoice does", () => {
    const bill = run(
      { ...emptyBill(NORTH, "k-1"), discount: "10", discountKind: "percent" },
      { type: "addService", service: haircut },
      {
        type: "updateLine",
        key: "line-1",
        patch: { qty: "2", discountKind: "amount", discount: "50" },
      },
      { type: "addCustom", taxRateId: RATE },
      {
        type: "updateLine",
        key: "line-2",
        patch: { description: "Oil", unitPrice: "1,200", discountKind: "percent", discount: "5" },
      },
    );
    expect(previewBody(bill, services)).toEqual({
      branchId: NORTH,
      placeOfSupply: null,
      lines: [
        { unitPrice: 600, qty: 2, discount: 50, taxRateId: RATE, priceIncludesTax: null },
        {
          unitPrice: 1200,
          qty: 1,
          discount: 0,
          discountPercent: 5,
          taxRateId: RATE,
          priceIncludesTax: null,
        },
      ],
      discount: { percent: 10 },
    });
  });

  it("is null until every line can be billed", () => {
    const bill = run(
      start(),
      { type: "addService", service: haircut },
      { type: "addCustom", taxRateId: null },
    );
    expect(previewBody(bill, services)).toBeNull();
    expect(previewBody(start(), services)).toBeNull();
  });
});

describe("invoiceBody", () => {
  it("sends only what the cashier chose; the catalogue fills in the rest", () => {
    const bill = run(
      {
        ...start(),
        walkIn: { name: " Ravi ", phone: "" },
        buyerGstin: "29abcde1234f1z5",
        notes: " ",
      },
      { type: "addService", service: haircut },
      {
        type: "updateLine",
        key: "line-1",
        patch: { staffId: "s-1", discountKind: "percent", discount: "10" },
      },
      { type: "addCustom", taxRateId: null },
      { type: "updateLine", key: "line-2", patch: { description: " Oil ", unitPrice: "200" } },
      { type: "set", patch: { discount: "50", discountKind: "amount", approvalCode: "abcd-efgh" } },
    );
    expect(invoiceBody(bill)).toEqual({
      branchId: MAIN,
      billTo: { name: "Ravi", phone: undefined },
      buyerGstin: "29ABCDE1234F1Z5",
      placeOfSupply: undefined,
      notes: undefined,
      idempotencyKey: "pos-k-1",
      discount: { amount: 50 },
      discountApprovalCode: "abcd-efgh",
      lines: [
        { serviceId: haircut.id, qty: 1, discountPercent: 10, staffId: "s-1" },
        { description: "Oil", unitPrice: 200, taxRateId: null, qty: 1, staffId: null },
      ],
    });
  });

  it("bills a customer instead of a walk-in", () => {
    const bill = run(
      { ...start(), walkIn: { name: "ignored", phone: "" } },
      { type: "set", patch: { customer: { id: "c-1", name: "Asha", phone: null } } },
      { type: "addService", service: haircut },
    );
    const body = invoiceBody(bill);
    expect(body.customerId).toBe("c-1");
    expect(body).not.toHaveProperty("billTo");
  });

  it("passes the invoice schema", () => {
    const bill = run(start(), { type: "addService", service: haircut });
    expect(
      createBillSchema.safeParse({
        invoice: invoiceBody(bill),
        payments: [{ method: "cash", amount: "" }],
      }).success,
    ).toBe(true);
  });
});

describe("payments at the counter", () => {
  it("gives the blank payment whatever is left of the total", () => {
    expect(resolvePayments(1180, [{ method: "cash" }])).toEqual([{ method: "cash", amount: 1180 }]);
    expect(
      resolvePayments(1180.5, [
        { method: "upi", amount: 1000, reference: "R1" },
        { method: "cash" },
      ]),
    ).toEqual([
      { method: "upi", amount: 1000, reference: "R1" },
      { method: "cash", amount: 180.5 },
    ]);
    // Nothing left: the blank one is dropped; too much is left for the database to refuse.
    expect(resolvePayments(500, [{ method: "upi", amount: 500 }, { method: "cash" }])).toEqual([
      { method: "upi", amount: 500 },
    ]);
    expect(resolvePayments(0, [{ method: "cash" }])).toEqual([]);
  });

  it("allows one blank amount at most", () => {
    const invoice = invoiceBody(run(start(), { type: "addService", service: haircut }));
    const parsed = createBillSchema.safeParse({
      invoice,
      payments: [{ method: "cash" }, { method: "upi", amount: "" }],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0].message).toBe("Leave the amount blank on one payment at most.");
    expect(createBillSchema.parse({ invoice }).payments).toEqual([]);
  });

  it("works out the change", () => {
    expect(changeDue("2,000", 1180)).toBe(820);
    expect(changeDue("1000", 1180.5)).toBe(-180.5);
    expect(changeDue("", 100)).toBeNull();
  });

  it("asks for a code only above the limit, and only when the cashier can't approve", () => {
    expect(needsApprovalCode(15, 10, false)).toBe(true);
    expect(needsApprovalCode(15, 10, true)).toBe(false);
    expect(needsApprovalCode(10, 10, false)).toBe(false);
    expect(needsApprovalCode(50, null, false)).toBe(false);
  });
});
