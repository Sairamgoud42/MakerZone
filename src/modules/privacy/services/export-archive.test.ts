import { describe, expect, it } from "vitest";

import {
  cellOf,
  fileEntryName,
  readmeText,
  tableCsv,
  tableEntryName,
  tableJson,
  teamCsv,
} from "./export-archive";

describe("data export contents", () => {
  it("turns values into spreadsheet cells", () => {
    expect(cellOf(null)).toBe("");
    expect(cellOf(undefined)).toBe("");
    expect(cellOf(12.5)).toBe(12.5);
    expect(cellOf(true)).toBe("true");
    expect(cellOf(false)).toBe("false");
    expect(cellOf("Ravi")).toBe("Ravi");
    expect(cellOf({ city: "Pune" })).toBe('{"city":"Pune"}');
    expect(cellOf(["a", "b"])).toBe('["a","b"]');
  });

  it("writes a table as CSV in the planned column order, formulas guarded", () => {
    const csv = tableCsv(
      ["id", "full_name", "phone", "tags"],
      [
        { full_name: "Ravi, Jr.", id: "c1", phone: "+919800000000", tags: ["vip"] },
        { id: "c2", full_name: "=HYPERLINK()", phone: null },
      ],
    );
    expect(csv).toBe(
      '\uFEFFid,full_name,phone,tags\r\nc1,"Ravi, Jr.",\'+919800000000,"[""vip""]"\r\nc2,\'=HYPERLINK(),,\r\n',
    );
  });

  it("an empty table still has its header row", () => {
    expect(tableCsv(["id", "name"], [])).toBe("\uFEFFid,name\r\n");
  });

  it("writes JSON with the exact values, one row per line", () => {
    const rows = [
      { id: "c1", phone: "+919800000000", total: 1180.5 },
      { id: "c2", phone: null, total: 0 },
    ];
    const json = tableJson(rows);
    expect(json.split("\n")).toHaveLength(5);
    expect(JSON.parse(json)).toEqual(rows);
    expect(tableJson([])).toBe("[]\n");
  });

  it("names a table's files, big tables continuing in numbered ones", () => {
    expect(tableEntryName("customers", 1, "csv")).toBe("csv/customers.csv");
    expect(tableEntryName("customers", 2, "csv")).toBe("csv/customers-2.csv");
    expect(tableEntryName("invoices", 3, "json")).toBe("json/invoices-3.json");
  });

  it("lists the team with their roles", () => {
    const csv = teamCsv([
      {
        user_id: "u1",
        name: "Asha",
        email: "asha@example.com",
        phone: null,
        status: "active",
        is_owner: true,
        all_branches: true,
        joined_at: "2027-01-01T00:00:00+00:00",
        roles: ["Owner", "Manager"],
      },
    ]);
    expect(csv.split("\r\n")[0]).toBe(
      "\uFEFFname,email,phone,status,is_owner,all_branches,roles,joined_at,user_id",
    );
    expect(csv.split("\r\n")[1]).toBe(
      'Asha,asha@example.com,,active,true,true,"Owner, Manager",2027-01-01T00:00:00+00:00,u1',
    );
  });

  it("keeps uploaded files' names inside their folder", () => {
    expect(fileEntryName("files", "f1", "Report March.pdf")).toBe("files/f1-Report March.pdf");
    expect(fileEntryName("files", "f2", "../../etc/passwd")).toBe("files/f2-_.._etc_passwd");
    expect(fileEntryName("support", "s1", 'a\\b:c*?"<>|\u0001.png')).toBe(
      "support/s1-a_b_c_______.png",
    );
    expect(fileEntryName("files", "f3", null)).toBe("files/f3");
    expect(fileEntryName("files", "f4", "...")).toBe("files/f4");
    const long = `${"x".repeat(200)}.pdf`;
    expect(fileEntryName("files", "f5", long)).toBe(`files/f5-${long.slice(-100)}`);
  });

  it("explains the export in the README", () => {
    const readme = readmeText({
      businessName: "Glow Salon",
      requestedAt: "2027-01-17T09:00:00+00:00",
      days: 7,
    });
    expect(readme).toContain("Data export of Glow Salon from MakerZone");
    expect(readme).toContain("csv/files.csv says what each one is for");
    expect(readme).toContain("manifest.json");
    expect(readme).toContain("7 days");
  });
});
