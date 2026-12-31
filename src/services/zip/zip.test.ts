/** The real fflate, in memory: what ZipWriter writes, unzipSync reads back. */
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { isCompressedType, ZipWriter } from "./index";

const utf8 = (text: string) => new TextEncoder().encode(text);
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

describe("ZipWriter", () => {
  it("writes files that unzip to the same bytes, deflated or stored", () => {
    const zip = new ZipWriter();
    const csv = utf8("name,phone\r\nRavi,'+919800000000\r\n".repeat(200));
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    zip.add("csv/customers.csv", csv);
    zip.add("files/a1-photo.png", png, { compress: false });
    zip.add("support/b2-ಚಿತ್ರ.txt", utf8("ಕನ್ನಡ"));
    expect(zip.files).toBe(3);
    // Written as it goes: the deflated CSV is far smaller than the text.
    expect(zip.size).toBeGreaterThan(0);
    expect(zip.size).toBeLessThan(csv.length);

    const files = unzipSync(zip.finish());
    expect(Object.keys(files).sort()).toEqual([
      "csv/customers.csv",
      "files/a1-photo.png",
      "support/b2-ಚಿತ್ರ.txt",
    ]);
    expect(text(files["csv/customers.csv"])).toBe(text(csv));
    expect([...files["files/a1-photo.png"]!]).toEqual([...png]);
    expect(text(files["support/b2-ಚಿತ್ರ.txt"])).toBe("ಕನ್ನಡ");
  });

  it("finishes once; nothing can be added after", () => {
    const zip = new ZipWriter();
    zip.add("a.txt", utf8("a"));
    const bytes = zip.finish();
    expect(zip.finish()).toBe(bytes);
    expect(() => zip.add("b.txt", utf8("b"))).toThrow(/finished/);
  });

  it("an empty archive is still a ZIP file", () => {
    expect(Object.keys(unzipSync(new ZipWriter().finish()))).toEqual([]);
  });
});

describe("isCompressedType", () => {
  it("stores images, PDFs and archives as they are; deflates text and SVG", () => {
    expect(isCompressedType("image/jpeg")).toBe(true);
    expect(isCompressedType("image/PNG")).toBe(true);
    expect(isCompressedType("application/pdf")).toBe(true);
    expect(isCompressedType("application/zip")).toBe(true);
    expect(
      isCompressedType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    ).toBe(true);
    expect(isCompressedType("image/svg+xml")).toBe(false);
    expect(isCompressedType("text/csv")).toBe(false);
    expect(isCompressedType("application/json")).toBe(false);
  });
});
