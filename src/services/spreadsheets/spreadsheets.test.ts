/** The real parsers and writers (papaparse, exceljs), in memory. */
import { describe, expect, it } from "vitest";

import { isAppError } from "@/lib/errors";

import {
  readSpreadsheet,
  safeCsvCell,
  spreadsheetFormat,
  toCsv,
  toXlsx,
  zipUnpackedSize,
} from "./index";

const utf8 = (text: string) => new TextEncoder().encode(text);

describe("CSV", () => {
  it("writes a BOM, CRLF lines, quotes where needed, and guards formulas", () => {
    expect(
      toCsv([
        ["Name", "Phone"],
        ["Rao, Asha", "+91 98765 43210"],
        ["=1+1", 42],
      ]),
    ).toBe("\uFEFFName,Phone\r\n\"Rao, Asha\",'+91 98765 43210\r\n'=1+1,42\r\n");
    expect(["=A1", "+1", "-1", "@x", "\tx", "plain"].map(safeCsvCell)).toEqual([
      "'=A1",
      "'+1",
      "'-1",
      "'@x",
      "'\tx",
      "plain",
    ]);
  });

  it("reads rows with their numbers, skipping blank ones, through quotes and a BOM", async () => {
    const rows = await readSpreadsheet(
      utf8('\uFEFFName,Notes\r\nAsha,"two\nlines"\r\n,\r\nRavi,x\r\n'),
      "csv",
      10,
    );
    expect(rows).toEqual([
      { line: 1, cells: ["Name", "Notes"] },
      { line: 2, cells: ["Asha", "two\nlines"] },
      { line: 4, cells: ["Ravi", "x"] },
    ]);
  });

  it("reads Windows-1252 files from older Excel", async () => {
    const latin1 = new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0x0a, 0x52, 0xe9, 0x6d, 0x79]); // Name\nRémy
    expect((await readSpreadsheet(latin1, "csv", 10))[1].cells).toEqual(["Rémy"]);
  });

  it("refuses more rows than allowed", async () => {
    await expect(readSpreadsheet(utf8("h\n1\n2\n3\n"), "csv", 2)).rejects.toSatisfy(
      (e: unknown) => isAppError(e) && e.message === "Import at most 2 rows at a time.",
    );
  });
});

describe("Excel", () => {
  it("round-trips text, numbers and dates, and never turns text into formulas", async () => {
    const bytes = await toXlsx([
      {
        name: "Customers",
        rows: [
          ["Name", "Price", "Note"],
          ["Asha", 1500, '=HYPERLINK("x")'],
        ],
        header: true,
      },
    ]);
    expect(spreadsheetFormat("customers.xlsx", bytes)).toBe("xlsx");
    expect(zipUnpackedSize(bytes)).toBeGreaterThan(0);
    expect(await readSpreadsheet(bytes, "xlsx", 10)).toEqual([
      { line: 1, cells: ["Name", "Price", "Note"] },
      { line: 2, cells: ["Asha", "1500", '=HYPERLINK("x")'] },
    ]);
  });

  it("refuses a zip that would unpack to more than 64 MB", async () => {
    // A central directory entry declaring 4 GB, and the end record pointing at it.
    const bytes = new Uint8Array(46 + 22);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint32(24, 0xfffffff0, true);
    view.setUint32(46, 0x06054b50, true);
    view.setUint16(46 + 10, 1, true);
    view.setUint32(46 + 16, 0, true);
    expect(zipUnpackedSize(bytes)).toBe(0xfffffff0);
    await expect(readSpreadsheet(bytes, "xlsx", 10)).rejects.toSatisfy(
      (e: unknown) => isAppError(e) && e.code === "VALIDATION_FAILED",
    );
  });
});

describe("spreadsheetFormat", () => {
  it("goes by content, not just the name", () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]);
    expect(spreadsheetFormat("a.csv", utf8("Name\nAsha"))).toBe("csv");
    expect(spreadsheetFormat("a.xlsx", zip)).toBe("xlsx");
    expect(spreadsheetFormat("a.csv", zip)).toBeNull(); // a zip named .csv
    expect(spreadsheetFormat("a.xlsx", utf8("Name"))).toBeNull(); // text named .xlsx
    expect(spreadsheetFormat("a.csv", new Uint8Array([0x4e, 0, 0x61]))).toBeNull(); // binary
    expect(spreadsheetFormat("a.pdf", utf8("%PDF-"))).toBeNull();
  });
});
