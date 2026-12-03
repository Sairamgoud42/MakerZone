/**
 * PDF invoices (Task 6.9). The invoice is read through RLS like getInvoice
 * (NOT_FOUND outside the caller's branches) and rendered on the server with
 * the business's branding. Nothing is stored: each download is rendered from
 * the invoice's snapshots, so it always matches the issued invoice.
 *
 * Branding is optional decoration: if it can't be read, or the logo is a
 * format PDFs can't embed (WebP), the invoice is still produced without it.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { downloadBrandingImage, getBranding } from "@/modules/tenants/server";
import { pdfImageFormat, renderPdf } from "@/services/pdf";
import type { Database } from "@/types/database";

import { invoiceFileName } from "../invoice-format";
import { invoiceDocument, type InvoicePdfBranding } from "../pdf/invoice-document";
import { getInvoice } from "./invoices";

type Client = SupabaseClient<Database>;

export interface InvoicePdf {
  /** "INV-26-27-0001.pdf" */
  fileName: string;
  pdf: Buffer;
}

const NO_BRANDING: InvoicePdfBranding = { accentColour: null, footer: null, logo: null };

async function pdfBranding(client: Client, tenantId: string): Promise<InvoicePdfBranding> {
  try {
    const branding = await getBranding(client, tenantId, { signUrls: false });
    const format = branding.logo ? pdfImageFormat(branding.logo.mime) : null;
    const image =
      branding.logo && format ? await downloadBrandingImage(client, branding.logo) : null;
    return {
      accentColour: branding.primaryColour,
      footer: branding.invoiceFooter,
      logo: image && format ? { data: Buffer.from(image.data), format } : null,
    };
  } catch (error) {
    logger.warn("invoice pdf rendered without branding", { err: error });
    return NO_BRANDING;
  }
}

export async function renderInvoicePdf(
  client: Client,
  tenantId: string,
  invoiceId: string,
): Promise<InvoicePdf> {
  const [invoice, branding] = await Promise.all([
    getInvoice(client, tenantId, invoiceId),
    pdfBranding(client, tenantId),
  ]);
  let pdf: Buffer;
  try {
    pdf = await renderPdf(invoiceDocument(invoice, branding));
  } catch (error) {
    // A logo that passed the upload checks can still be unreadable (corrupt
    // data): the invoice matters more than the logo.
    if (!branding.logo) throw error;
    logger.warn("invoice pdf logo could not be drawn", { err: error });
    pdf = await renderPdf(invoiceDocument(invoice, { ...branding, logo: null }));
  }
  return { fileName: invoiceFileName(invoice.invoiceNumber), pdf };
}
