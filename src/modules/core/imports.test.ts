import { describe, expect, it } from "vitest";

import {
  checkCustomerRow,
  checkServiceRow,
  cleanCell,
  duplicateKeys,
  findTaxRate,
  importTemplate,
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
  });
});
