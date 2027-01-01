import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  PRODUCT_UNITS,
  createProductSchema,
  formatQuantity,
  priceRange,
  unitLabel,
  updateProductSchema,
  updateProductVariantSchema,
  variantLabel,
} from "./products";

const simple = { name: "Argan shampoo", variants: [{ sellingPrice: "450" }] };
const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.success ? [] : (result.error?.issues.map((i) => i.message) ?? []);

describe("createProductSchema", () => {
  it("takes a simple product with one variant, with defaults", () => {
    const parsed = createProductSchema.parse(simple);
    expect(parsed).toMatchObject({
      name: "Argan shampoo",
      unit: "PCS",
      variants: [{ attributes: {}, sellingPrice: 450 }],
    });
  });

  it("turns blanks into 'not set' and amounts into numbers", () => {
    const parsed = createProductSchema.parse({
      ...simple,
      brand: " ",
      hsnCode: "",
      variants: [
        {
          sku: "",
          barcode: "",
          sellingPrice: "1,299.50",
          mrp: "1500",
          minStock: "2.5",
          reorderQty: "",
        },
      ],
    });
    expect(parsed.brand).toBeNull();
    expect(parsed.hsnCode).toBeNull();
    expect(parsed.variants[0]).toMatchObject({
      sku: null,
      barcode: null,
      sellingPrice: 1299.5,
      mrp: 1500,
      minStock: 2.5,
      reorderQty: null,
    });
  });

  it("needs a variant with a selling price", () => {
    expect(messages(createProductSchema.safeParse({ name: "X", variants: [] }))).toContain(
      "Add at least one variant.",
    );
    expect(messages(createProductSchema.safeParse({ name: "X", variants: [{}] }))).toContain(
      "Enter an amount.",
    );
  });

  it("never prices a variant above its MRP", () => {
    const result = createProductSchema.safeParse({
      name: "X",
      variants: [{ sellingPrice: 600, mrp: 500 }],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ["variants", 0, "sellingPrice"],
      message: "The selling price can't be above the MRP.",
    });
  });

  it("checks units, HSN codes, SKUs and barcodes", () => {
    const bad = createProductSchema.safeParse({
      name: "X",
      unit: "BUCKET",
      hsnCode: "33-05",
      variants: [{ sellingPrice: 1, sku: "has space", barcode: "12" }],
    });
    expect(messages(bad)).toEqual(
      expect.arrayContaining([
        "Choose a unit.",
        "Use the 4–8 digit HSN code, e.g. 3305.",
        "Use up to 40 letters, digits, dots, dashes or slashes.",
        "Use the 4–48 character code on the pack.",
      ]),
    );
  });

  it("takes variants with the same option names", () => {
    const parsed = createProductSchema.parse({
      name: "Hair oil",
      variants: [
        { attributes: { " Size ": " 100 ml " }, sellingPrice: 199 },
        { attributes: { Size: "200 ml" }, sellingPrice: 349 },
      ],
    });
    expect(parsed.variants.map((v) => v.attributes)).toEqual([
      { Size: "100 ml" },
      { Size: "200 ml" },
    ]);
  });

  it("refuses several variants that can't be told apart", () => {
    const check = (variants: unknown[]) =>
      messages(createProductSchema.safeParse({ name: "X", variants }));
    expect(check([{ sellingPrice: 1 }, { sellingPrice: 2 }])).toContain(
      "Give each variant its options, e.g. Size: M.",
    );
    expect(
      check([
        { attributes: { Size: "M" }, sellingPrice: 1 },
        { attributes: { Colour: "Red" }, sellingPrice: 2 },
      ]),
    ).toContain("Give every variant the same option names, e.g. Size and Colour.");
    expect(
      check([
        { attributes: { Size: "M" }, sellingPrice: 1 },
        { attributes: { Size: "M" }, sellingPrice: 2 },
      ]),
    ).toContain("Two variants have the same options.");
    expect(
      check([
        { attributes: { Size: "S" }, sku: "ab-1", sellingPrice: 1 },
        { attributes: { Size: "M" }, sku: "AB-1", sellingPrice: 2 },
      ]),
    ).toContain("Give each variant its own SKU.");
  });

  it("allows up to 3 options per variant", () => {
    const result = createProductSchema.safeParse({
      name: "X",
      variants: [{ attributes: { A: "1", B: "2", C: "3", D: "4" }, sellingPrice: 1 }],
    });
    expect(messages(result)).toContain("Use up to 3 options.");
  });
});

describe("updates", () => {
  it("needs at least one change", () => {
    expect(updateProductSchema.safeParse({}).success).toBe(false);
    expect(updateProductVariantSchema.safeParse({}).success).toBe(false);
    expect(updateProductSchema.parse({ categoryId: "" })).toEqual({ categoryId: null });
  });

  it("keeps the SKU and selling price set on a variant", () => {
    expect(updateProductVariantSchema.safeParse({ sku: "" }).success).toBe(false);
    expect(updateProductVariantSchema.safeParse({ sellingPrice: "" }).success).toBe(false);
    expect(updateProductVariantSchema.parse({ mrp: "" })).toEqual({ mrp: null });
  });
});

describe("units", () => {
  it("match the database's list", () => {
    const sql = readFileSync(
      join(process.cwd(), "supabase/migrations/20270122090000_product_catalogue.sql"),
      "utf8",
    );
    const check = /products_unit_check check \(unit in \(([^)]*)\)\)/.exec(sql)?.[1] ?? "";
    const codes = [...check.matchAll(/'([A-Z]{3})'/g)].map((m) => m[1]).sort();
    expect(codes).toEqual(Object.keys(PRODUCT_UNITS).sort());
  });

  it("read as names with their code", () => {
    expect(unitLabel("BTL")).toBe("Bottles (BTL)");
    expect(unitLabel("XYZ")).toBe("XYZ");
  });
});

describe("display", () => {
  it("labels variants by their option values", () => {
    expect(variantLabel({ Size: "M", Colour: "Red" })).toBe("M / Red");
    expect(variantLabel({})).toBe("");
  });

  it("shows quantities and price ranges", () => {
    expect(formatQuantity(1250.125)).toBe("1,250.125");
    expect(formatQuantity(12)).toBe("12");
    const rupees = (n: number) => `₹${n}`;
    expect(priceRange([450], rupees)).toBe("₹450");
    expect(priceRange([799, 199, 349], rupees)).toBe("₹199 – ₹799");
    expect(priceRange([], rupees)).toBe("");
  });
});
