import { describe, expect, it } from "vitest";

import {
  EXPORT_ENTITIES,
  IMPORT_ENTITIES,
  checkCustomerRow,
  checkOpeningStockRow,
  checkServiceRow,
  cleanCell,
  duplicateKeys,
  findTaxRate,
  importTemplate,
  indexOpeningStock,
  matchHeader,
  parseDate,
  parseYesNo,
} from "./imports";

const RATES = [
  {
    id: "00000000-0000-4000-8000-000000000005",
    name: "GST 5%",
    rate: 5,
    cessRate: 0,
    kind: "taxable",
  },
  {
    id: "00000000-0000-4000-8000-000000000018",
    name: "GST 18%",
    rate: 18,
    cessRate: 0,
    kind: "taxable",
  },
  {
    id: "00000000-0000-4000-8000-000000000181",
    name: "GST 18% + cess",
    rate: 18,
    cessRate: 12,
    kind: "taxable",
  },
  {
    id: "00000000-0000-4000-8000-0000000000e0",
    name: "Exempt",
    rate: 0,
    cessRate: 0,
    kind: "exempt",
  },
];

describe("matchHeader", () => {
  it("matches labels, keys and aliases in any case, ignoring required marks", () => {
    expect(
      matchHeader("customers", ["Name *", "MOBILE", "e-mail", "Favourite colour", "pin"]),
    ).toEqual({
      keys: ["fullName", "phone", "email", null, "pincode"],
      missing: [],
      unknown: ["Favourite colour"],
    });
  });

  it("names the required columns a file lacks, and uses the first of a repeated one", () => {
    expect(matchHeader("services", ["Name", "Price", "Price"])).toEqual({
      keys: ["name", "price", null],
      missing: ["Duration (minutes)"],
      unknown: [],
    });
  });
});

describe("cells", () => {
  it("drops the ' our CSV exports add, and nothing else", () => {
    expect(cleanCell("'+91 98765 43210")).toBe("+91 98765 43210");
    expect(cleanCell("'=SUM(A1)")).toBe("=SUM(A1)");
    expect(cleanCell("'quoted'")).toBe("'quoted'");
    expect(cleanCell("  Asha ")).toBe("Asha");
    expect(cleanCell(undefined)).toBe("");
  });

  it("reads yes / no and dates as people write them", () => {
    expect([
      parseYesNo("Yes"),
      parseYesNo("n"),
      parseYesNo("1"),
      parseYesNo(""),
      parseYesNo("maybe"),
    ]).toEqual([true, false, true, undefined, "maybe"]);
    expect(parseDate("14/05/1990")).toBe("1990-05-14");
    expect(parseDate("4-5-1990")).toBe("1990-05-04");
    expect(parseDate("1990-05-14")).toBe("1990-05-14");
    expect(parseDate("May 14")).toBe("May 14");
  });
});

describe("checkCustomerRow", () => {
  it("turns a row into create_customer's input, as the form would", () => {
    expect(
      checkCustomerRow(2, {
        fullName: " Asha Rao ",
        phone: "98765 43210",
        email: "Asha@Example.com",
        gender: "F",
        dob: "14/05/1990",
        line1: "12 MG Road",
        city: "Bengaluru",
        marketingConsent: "yes",
      }),
    ).toEqual({
      ready: {
        line: 2,
        data: {
          full_name: "Asha Rao",
          phone_e164: "+919876543210",
          email: "asha@example.com",
          gender: "female",
          dob: "1990-05-14",
          address: { line1: "12 MG Road", city: "Bengaluru" },
          marketing_consent: true,
        },
      },
      problems: [],
    });
  });

  it("names the column of each problem", () => {
    const checked = checkCustomerRow(7, {
      fullName: "",
      phone: "12345",
      gender: "x",
      dob: "2999-01-01",
    });
    expect(checked.ready).toBeNull();
    expect(checked.problems.map((p) => [p.line, p.column])).toEqual([
      [7, "Name"],
      [7, "Phone"],
      [7, "Gender"],
      [7, "Date of birth"],
    ]);
  });
});

describe("checkServiceRow", () => {
  it("turns a row into create_service's input, with the tax rate found by name or %", () => {
    expect(
      checkServiceRow(
        3,
        {
          name: "Haircut",
          category: "Hair",
          durationMin: "30",
          price: "1,500",
          taxRate: "18%",
          isOnlineBookable: "no",
        },
        RATES,
      ),
    ).toEqual({
      ready: {
        line: 3,
        category: "Hair",
        data: {
          name: "Haircut",
          duration_min: 30,
          buffer_before_min: 0,
          buffer_after_min: 0,
          price: 1500,
          is_online_bookable: false,
          tax_rate_id: "00000000-0000-4000-8000-000000000018",
        },
      },
      problems: [],
    });
    expect(
      checkServiceRow(3, { name: "X", durationMin: "10", price: "1", taxRate: "exempt" }, RATES)
        .ready?.data.tax_rate_id,
    ).toBe("00000000-0000-4000-8000-0000000000e0");
  });

  it("refuses an unknown tax rate and invalid values", () => {
    const checked = checkServiceRow(
      4,
      { name: "Facial", durationMin: "0", price: "-5", taxRate: "12" },
      RATES,
    );
    expect(checked.ready).toBeNull();
    expect(checked.problems.map((p) => p.column)).toEqual([
      "Tax rate",
      "Duration (minutes)",
      "Price",
    ]);
  });

  it("finds tax rates, preferring the one without cess", () => {
    expect(findTaxRate(RATES, "18")?.id).toBe("00000000-0000-4000-8000-000000000018");
    expect(findTaxRate(RATES, "gst 18% + cess")?.id).toBe("00000000-0000-4000-8000-000000000181");
    expect(findTaxRate(RATES, "12")).toBeNull();
  });
});

describe("duplicateKeys", () => {
  it("are phone, email and code for customers; the name for services", () => {
    expect(
      duplicateKeys("customers", {
        line: 2,
        data: { phone_e164: "+91", email: "A@b.c", code: "C1" },
      }),
    ).toEqual([
      { field: "Phone", value: "+91" },
      { field: "Email", value: "a@b.c" },
      { field: "Customer code", value: "C1" },
    ]);
    expect(duplicateKeys("services", { line: 2, data: { name: "Haircut" } })).toEqual([
      { field: "Name", value: "haircut" },
    ]);
  });

  it("is the item at its warehouse for opening stock", () => {
    expect(
      duplicateKeys("opening_stock", { line: 2, data: { warehouse_id: "w1", variant_id: "v1" } }),
    ).toEqual([{ field: "SKU", value: "w1:v1" }]);
  });
});

const W1 = "00000000-0000-4000-8000-0000000000a1";
const W2 = "00000000-0000-4000-8000-0000000000a2";
const W3 = "00000000-0000-4000-8000-0000000000a3";
const V1 = "00000000-0000-4000-8000-0000000000b1";
const V2 = "00000000-0000-4000-8000-0000000000b2";
const STOCK = indexOpeningStock(
  [
    { id: W1, code: "WH-1", name: "Main store" },
    { id: W2, code: "NORTH", name: "Back room" },
    { id: W3, code: "SOUTH", name: "back room" },
  ],
  [
    { id: V1, sku: "SKU-00001", barcode: "8901234567890", label: "Shampoo (200 ml)" },
    { id: V2, sku: "OIL-1", barcode: null, label: "Hair oil" },
  ],
);
const stockRow = (values: Record<string, string>) => checkOpeningStockRow(4, values, STOCK);

describe("checkOpeningStockRow", () => {
  it("finds the warehouse by code or name and the item by SKU or barcode", () => {
    expect(
      stockRow({ warehouse: "wh-1", sku: "sku-00001", quantity: "1,200.5", unitCost: "₹ 45.50" }),
    ).toEqual({
      ready: {
        line: 4,
        data: {
          warehouse_id: W1,
          variant_id: V1,
          quantity: 1200.5,
          unit_cost: 45.5,
          warehouse: "Main store",
          item: "Shampoo (200 ml)",
        },
      },
      problems: [],
    });
    // By name (any case) and barcode; no cost: the purchase price (left to the database).
    expect(
      stockRow({ warehouse: " main STORE ", barcode: "8901234567890", quantity: "3" }).ready?.data,
    ).toEqual({
      warehouse_id: W1,
      variant_id: V1,
      quantity: 3,
      warehouse: "Main store",
      item: "Shampoo (200 ml)",
    });
    // Both given and the same item.
    expect(
      stockRow({ warehouse: "NORTH", sku: "SKU-00001", barcode: "8901234567890", quantity: "2" })
        .problems,
    ).toEqual([]);
  });

  it("names the column of each problem", () => {
    const problems = (values: Record<string, string>) =>
      stockRow(values).problems.map((p) => [p.column, p.message]);
    expect(problems({ quantity: "1" })).toEqual([
      ["Warehouse", "Enter the warehouse's code or name."],
      ["SKU", "Enter the item's SKU or barcode."],
    ]);
    expect(problems({ warehouse: "Back room", sku: "OIL-1", quantity: "1" })).toEqual([
      ["Warehouse", 'More than one warehouse is called "Back room"; use its code.'],
    ]);
    expect(problems({ warehouse: "Attic", sku: "NOPE", quantity: "1" })).toEqual([
      [
        "Warehouse",
        'No warehouse you can use has the code or name "Attic". Add it under Warehouses first.',
      ],
      ["SKU", 'No item has the SKU "NOPE". Add it under Products first.'],
    ]);
    expect(problems({ warehouse: "WH-1", barcode: "000000", quantity: "1" })).toEqual([
      ["Barcode", 'No item has the barcode "000000".'],
    ]);
    expect(
      problems({ warehouse: "WH-1", sku: "OIL-1", barcode: "8901234567890", quantity: "1" }),
    ).toEqual([["Barcode", "This barcode is Shampoo (200 ml)'s, not the SKU's item."]]);
    expect(problems({ warehouse: "WH-1", sku: "OIL-1", barcode: "000000", quantity: "1" })).toEqual(
      [["Barcode", "The SKU's item doesn't have the barcode \"000000\"."]],
    );
    expect(problems({ warehouse: "WH-1", sku: "OIL-1", quantity: "" })).toEqual([
      ["Quantity", "Enter a quantity."],
    ]);
    expect(problems({ warehouse: "WH-1", sku: "OIL-1", quantity: "0" })).toEqual([
      ["Quantity", "Enter a quantity above 0."],
    ]);
    expect(problems({ warehouse: "WH-1", sku: "OIL-1", quantity: "1.2345" })).toEqual([
      ["Quantity", "Use at most 3 decimals."],
    ]);
    expect(problems({ warehouse: "WH-1", sku: "OIL-1", quantity: "1", unitCost: "-2" })).toEqual([
      ["Cost each", "The cost can't be negative."],
    ]);
    expect(problems({ warehouse: "WH-1", sku: "OIL-1", quantity: "1", unitCost: "2.345" })).toEqual(
      [["Cost each", "Use at most 2 decimals."]],
    );
    expect(problems({ warehouse: "WH-1", sku: "OIL-1", quantity: "ten" })).toEqual([
      ["Quantity", "Enter a quantity."],
    ]);
  });
});

describe("entities", () => {
  it("imports opening stock, but exports only customers and services", () => {
    expect(IMPORT_ENTITIES).toContain("opening_stock");
    expect(EXPORT_ENTITIES).toEqual(["customers", "services"]);
  });
});

describe("importTemplate", () => {
  it("marks required columns and explains each one", () => {
    const t = importTemplate("services");
    expect(t.header.slice(0, 4)).toEqual(["Name *", "Category", "Duration (minutes) *", "Price *"]);
    expect(t.example.slice(0, 4)).toEqual(["Haircut", "Hair", "30", "500"]);
    expect(t.notes[0]).toEqual(["Column", "Required", "What to write"]);
    // The template's own example row passes the checks.
    const match = matchHeader("services", t.header);
    const values = Object.fromEntries(match.keys.map((k, i) => [k, t.example[i]]));
    expect(checkServiceRow(2, values, RATES).problems).toEqual([]);
    const c = importTemplate("customers");
    const cm = matchHeader("customers", c.header);
    expect(
      checkCustomerRow(2, Object.fromEntries(cm.keys.map((k, i) => [k, c.example[i]]))).problems,
    ).toEqual([]);
    const o = importTemplate("opening_stock");
    expect(o.header).toEqual([
      "Warehouse *",
      "Product",
      "SKU",
      "Barcode",
      "Quantity *",
      "Cost each",
    ]);
    const om = matchHeader("opening_stock", o.header);
    expect(om.missing).toEqual([]);
    const example = Object.fromEntries(om.keys.map((k, i) => [k, o.example[i]]));
    expect(
      checkOpeningStockRow(
        2,
        example,
        indexOpeningStock(
          [{ id: W1, code: "WH-1", name: "Main" }],
          [{ id: V1, sku: "SKU-00001", barcode: null, label: "Shampoo" }],
        ),
      ).problems,
    ).toEqual([]);
    // What people call these columns.
    expect(
      matchHeader("opening_stock", ["Location", "Item code", "Qty", "Cost price"]).keys,
    ).toEqual(["warehouse", "sku", "quantity", "unitCost"]);
  });
});
