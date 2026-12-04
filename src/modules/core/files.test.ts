import { describe, expect, it } from "vitest";

import {
  acceptFor,
  fileProblem,
  formatBytes,
  registerFileSchema,
  sniffFileType,
  uploadPathPattern,
  uploadUrlSchema,
} from "./files";

const bytes = (...values: (number | string)[]) =>
  new Uint8Array(
    values.flatMap((v) => (typeof v === "string" ? [...v].map((c) => c.charCodeAt(0)) : [v])),
  );

describe("sniffFileType", () => {
  it("tells the allowed types from their first bytes", () => {
    expect(sniffFileType(bytes("%PDF-1.7\n"))).toBe("application/pdf");
    expect(sniffFileType(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0, 0))).toBe("image/png");
    expect(sniffFileType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffFileType(bytes("RIFF", 1, 2, 3, 4, "WEBPVP8 "))).toBe("image/webp");
  });

  it("refuses anything else, whatever it is called", () => {
    expect(sniffFileType(bytes("<html><script>"))).toBeNull();
    expect(sniffFileType(bytes("<?xml version"))).toBeNull(); // SVG
    expect(sniffFileType(bytes("RIFF", 1, 2, 3, 4, "WAVEfmt "))).toBeNull();
    expect(sniffFileType(bytes("%PD"))).toBeNull();
    expect(sniffFileType(new Uint8Array())).toBeNull();
  });
});

describe("fileProblem", () => {
  it("checks the type and size before anything is uploaded", () => {
    expect(fileProblem("customer_document", { type: "application/pdf", size: 2048 })).toBeNull();
    expect(fileProblem("customer_document", { type: "image/svg+xml", size: 10 })).toBe(
      "Use a PDF, PNG, JPEG or WebP file.",
    );
    expect(fileProblem("customer_document", { type: "image/png", size: 0 })).toBe(
      "This file is empty.",
    );
    expect(
      fileProblem("customer_document", { type: "image/png", size: 10 * 1024 * 1024 + 1 }),
    ).toBe("The file must be at most 10 MB.");
  });
});

describe("formatBytes", () => {
  it("is short and readable", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(1536 * 1024)).toBe("1.5 MB");
    expect(formatBytes(10 * 1024 * 1024)).toBe("10 MB");
    expect(formatBytes(250 * 1024)).toBe("250 KB");
  });
});

describe("uploadPathPattern", () => {
  const tenant = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const customer = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
  const file = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
  const pattern = uploadPathPattern("customer_document", tenant, customer)!;

  it("matches only this business's uploads for this record", () => {
    expect(pattern.test(`${tenant}/core/customers/${customer}/${file}.pdf`)).toBe(true);
    expect(pattern.test(`${tenant}/core/customers/${customer}/${file}.jpg`)).toBe(true);
    expect(pattern.test(`${customer}/core/customers/${customer}/${file}.pdf`)).toBe(false);
    expect(pattern.test(`${tenant}/core/customers/${file}/${file}.pdf`)).toBe(false);
    expect(pattern.test(`${tenant}/core/customers/${customer}/${file}.html`)).toBe(false);
    expect(pattern.test(`${tenant}/branding/logo/${file}.png`)).toBe(false);
    expect(pattern.test(`${tenant}/core/customers/${customer}/../x/${file}.pdf`)).toBe(false);
  });

  it("is null for ids that are not uuids", () => {
    expect(uploadPathPattern("customer_document", ".*", customer)).toBeNull();
  });
});

describe("schemas", () => {
  it("validate the upload requests", () => {
    expect(acceptFor("customer_document")).toBe(
      ".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp",
    );
    expect(
      uploadUrlSchema.parse({
        purpose: "customer_document",
        entityId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
        mime: " Application/PDF ",
        size: "2048",
      }),
    ).toEqual({
      purpose: "customer_document",
      entityId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
      mime: "application/pdf",
      size: 2048,
    });
    expect(
      uploadUrlSchema.safeParse({ purpose: "avatar", entityId: "x", mime: "a/b", size: 1 }).success,
    ).toBe(false);
    expect(
      registerFileSchema.safeParse({
        purpose: "customer_document",
        entityId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
        path: "p",
        extra: 1,
      }).success,
    ).toBe(false);
  });
});
