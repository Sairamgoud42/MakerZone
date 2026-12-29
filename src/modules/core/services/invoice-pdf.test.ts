/**
 * Renders real PDFs (fonts from src/services/pdf/fonts) from invoice
 * fixtures; the database reads are mocked. Text inside a PDF is compressed
 * and font-encoded, so these check structure: it renders, the pages, the
 * embedded font and image, and that every shape of invoice renders.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError, isAppError } from "@/lib/errors";
import { downloadBrandingImage, getBranding, type Branding } from "@/modules/tenants/server";
import type { Database } from "@/types/database";

import { renderInvoicePdf } from "./invoice-pdf";
import { getInvoice, type Invoice, type InvoiceLine } from "./invoices";

vi.mock("./invoices", () => ({ getInvoice: vi.fn() }));
vi.mock("@/modules/tenants/server", () => ({
  getBranding: vi.fn(),
  downloadBrandingImage: vi.fn(),
}));

const client = {} as SupabaseClient<Database>;

// 1×1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

function line(position: number, overrides: Partial<InvoiceLine> = {}): InvoiceLine {
  return {
    position,
    itemType: "service",
    itemId: "s-1",
    description: "Haircut & styling",
    hsnSac: "999721",
    staffId: null,
    qty: 1,
    unitPrice: 1000,
    gross: 1000,
    discount: 0,
    taxableValue: 1000,
    taxRate: 18,
    cessRate: 0,
    priceIncludesTax: false,
    cgst: 90,
    sgst: 90,
    igst: 0,
    cess: 0,
    lineTotal: 1180,
    ...overrides,
  };
}

const taxInvoice: Invoice = {
  id: "inv-1",
  invoiceNumber: "INV/26-27/0001",
  invoiceDate: "2026-12-03",
  branchId: "b-1",
  customerId: "c-1",
  billToName: "Asha Rao",
  docType: "tax_invoice",
  grandTotal: 1180,
  amountPaid: 0,
  status: "unpaid",
  currency: "INR",
  financialYear: "2026-27",
  issuedAt: "2026-12-03T05:00:00Z",
  supply: "intra",
  placeOfSupply: "29",
  buyerGstin: null,
  patientNumber: null,
  billTo: { name: "Asha Rao", phone: "+919800000000" },
  seller: {
    legalName: "Glow Salon Pvt Ltd",
    displayName: "Glow",
    branchName: "MG Road",
    gstin: "29ABCDE1234F1Z5",
    stateCode: "29",
    address: { line1: "12 MG Road", city: "Bengaluru", state: "Karnataka", pincode: "560001" },
  },
  taxRounding: "line",
  subtotal: 1000,
  discountTotal: 0,
  cgstTotal: 90,
  sgstTotal: 90,
  igstTotal: 0,
  cessTotal: 0,
  taxTotal: 180,
  roundOff: 0,
  invoiceDiscount: 0,
  discountPercent: 0,
  discountApproved: false,
  notes: null,
  cancelledAt: null,
  cancelReason: null,
  lines: [line(1)],
};

const branding: Branding = {
  appName: null,
  primaryColour: "#7c3aed",
  secondaryColour: null,
  theme: "system",
  emailFromName: null,
  invoiceFooter: "Thank you! Bank: HDFC 50100012345678, IFSC HDFC0000001.",
  logo: null,
  favicon: null,
};

const text = (pdf: Buffer) => pdf.toString("latin1");
const pageCount = (pdf: Buffer) =>
  Number(/\/Type \/Pages[^>]*?\/Count (\d+)/.exec(text(pdf))?.[1] ?? 0);

beforeEach(() => {
  vi.mocked(getInvoice).mockResolvedValue(taxInvoice);
  vi.mocked(getBranding).mockResolvedValue(branding);
  vi.mocked(downloadBrandingImage).mockResolvedValue({ data: PNG, mime: "image/png" });
});

describe("renderInvoicePdf", () => {
  it("renders a one-page invoice in Noto Sans, named after its number", async () => {
    const { fileName, pdf } = await renderInvoicePdf(client, "t-1", "inv-1");
    expect(fileName).toBe("INV-26-27-0001.pdf");
    expect(text(pdf).startsWith("%PDF-")).toBe(true);
    expect(pageCount(pdf)).toBe(1);
    // Subset fonts are named "ABCDEF+NotoSans-…"; no standard font is used.
    expect(text(pdf)).toMatch(/\/BaseFont \/[A-Z]{6}\+NotoSans-Regular/);
    expect(text(pdf)).toMatch(/\/BaseFont \/[A-Z]{6}\+NotoSans-Bold/);
    expect(text(pdf)).not.toMatch(/\/BaseFont \/Helvetica/);
    expect(getInvoice).toHaveBeenCalledWith(client, "t-1", "inv-1");
    expect(getBranding).toHaveBeenCalledWith(client, "t-1", { signUrls: false });
  });

  it("continues a long invoice on more pages", async () => {
    const lines = Array.from({ length: 70 }, (_, i) => line(i + 1));
    vi.mocked(getInvoice).mockResolvedValue({ ...taxInvoice, lines });
    const { pdf } = await renderInvoicePdf(client, "t-1", "inv-1");
    expect(pageCount(pdf)).toBeGreaterThan(1);
  });

  it("embeds a PNG or JPEG logo and leaves out WebP", async () => {
    const logo = { fileId: "f-1", path: "t-1/branding/logo/x.png", sizeBytes: 70, url: null };
    vi.mocked(getBranding).mockResolvedValue({
      ...branding,
      logo: { ...logo, mime: "image/png" },
    });
    const withLogo = await renderInvoicePdf(client, "t-1", "inv-1");
    expect(downloadBrandingImage).toHaveBeenCalledWith(client, { ...logo, mime: "image/png" });
    expect(text(withLogo.pdf)).toContain("/Subtype /Image");

    vi.mocked(downloadBrandingImage).mockClear();
    vi.mocked(getBranding).mockResolvedValue({
      ...branding,
      logo: { ...logo, path: "t-1/branding/logo/x.webp", mime: "image/webp" },
    });
    const withoutLogo = await renderInvoicePdf(client, "t-1", "inv-1");
    expect(downloadBrandingImage).not.toHaveBeenCalled();
    expect(text(withoutLogo.pdf)).not.toContain("/Subtype /Image");
  });

  it("leaves out a logo that can't be drawn", async () => {
    vi.mocked(getBranding).mockResolvedValue({
      ...branding,
      logo: {
        fileId: "f-1",
        path: "t-1/branding/logo/x.png",
        mime: "image/png",
        sizeBytes: 9,
        url: null,
      },
    });
    vi.mocked(downloadBrandingImage).mockResolvedValue({
      data: Buffer.concat([PNG.subarray(0, 40), Buffer.from("not really a png")]),
      mime: "image/png",
    });
    const { pdf } = await renderInvoicePdf(client, "t-1", "inv-1");
    expect(pageCount(pdf)).toBe(1);
    expect(text(pdf)).not.toContain("/Subtype /Image");
  });

  it("still renders when branding can't be read", async () => {
    vi.mocked(getBranding).mockRejectedValue(new Error("storage down"));
    const { pdf } = await renderInvoicePdf(client, "t-1", "inv-1");
    expect(pageCount(pdf)).toBe(1);
  });

  it.each<[string, Partial<Invoice>]>([
    [
      "bill of supply",
      {
        docType: "bill_of_supply",
        supply: null,
        placeOfSupply: null,
        seller: { legalName: "Small Shop", address: {} },
        billTo: {},
        lines: [line(1, { hsnSac: null, taxRate: 0, cgst: 0, sgst: 0, lineTotal: 1000 })],
        cgstTotal: 0,
        sgstTotal: 0,
        taxTotal: 0,
        grandTotal: 1000,
      },
    ],
    [
      "inter-state with cess, a buyer GSTIN and round-off",
      {
        supply: "inter",
        placeOfSupply: "27",
        buyerGstin: "27ABCDE1234F1Z5",
        billTo: {
          name: "Acme Pvt Ltd",
          email: "accounts@example.com",
          address: { line1: "1 Nariman Point", city: "Mumbai", state: "Maharashtra" },
        },
        lines: [
          line(1, {
            qty: 2.5,
            taxRate: 28,
            cessRate: 12,
            cgst: 0,
            sgst: 0,
            igst: 280,
            cess: 120,
            lineTotal: 1400,
            priceIncludesTax: true,
          }),
        ],
        cgstTotal: 0,
        sgstTotal: 0,
        igstTotal: 280,
        cessTotal: 120,
        taxTotal: 400,
        roundOff: -0.4,
        grandTotal: 1399.6,
      },
    ],
    [
      "discounted, part paid, with notes",
      {
        lines: [line(1, { discount: 100, taxableValue: 900, cgst: 81, sgst: 81, lineTotal: 1062 })],
        discountTotal: 100,
        invoiceDiscount: 100,
        discountPercent: 10,
        discountApproved: true,
        subtotal: 900,
        cgstTotal: 81,
        sgstTotal: 81,
        taxTotal: 162,
        grandTotal: 1062,
        amountPaid: 500,
        status: "partially_paid",
        notes: "Next visit: 2 weeks.",
      },
    ],
    [
      "cancelled",
      {
        status: "cancelled",
        cancelledAt: "2026-12-04T10:00:00Z",
        cancelReason: "Billed twice",
      },
    ],
  ])("renders a %s", async (_, overrides) => {
    vi.mocked(getInvoice).mockResolvedValue({ ...taxInvoice, ...overrides });
    const { pdf } = await renderInvoicePdf(client, "t-1", "inv-1");
    expect(pageCount(pdf)).toBe(1);
  });

  it("is NOT_FOUND for an invoice the caller can't see", async () => {
    vi.mocked(getInvoice).mockRejectedValue(new AppError("NOT_FOUND"));
    await expect(renderInvoicePdf(client, "t-1", "inv-1")).rejects.toSatisfy(
      (e: unknown) => isAppError(e) && e.code === "NOT_FOUND",
    );
  });
});
