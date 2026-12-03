/**
 * PDF adapter (§28: infrastructure adapters live in src/services). Modules
 * describe a document with @react-pdf/renderer components and call
 * renderPdf(); this file owns the fonts and the renderer.
 *
 * Fonts: Noto Sans (SIL OFL, fonts/OFL.txt), regular and bold. The PDF
 * standard fonts have no ₹ sign, so documents use PDF_FONT. Only the glyphs
 * a document uses are embedded. Indian scripts need their own Noto fonts,
 * added to PDF_FONT_FAMILIES as fallbacks when they are supported.
 *
 * The files are read from disk at render time; next.config.ts adds them to
 * the server trace of each route that renders PDFs.
 */
import "server-only";

import path from "node:path";

import { Font, renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import type { ReactElement } from "react";

export const PDF_FONT = "Noto Sans";
/** Pass as fontFamily: later families fill in characters the first lacks. */
export const PDF_FONT_FAMILIES = [PDF_FONT];

export const PDF_FONT_DIR = path.join(process.cwd(), "src/services/pdf/fonts");

let registered = false;

function registerFonts(): void {
  if (registered) return;
  Font.register({
    family: PDF_FONT,
    fonts: [
      { src: path.join(PDF_FONT_DIR, "NotoSans-Regular.ttf"), fontWeight: 400 },
      { src: path.join(PDF_FONT_DIR, "NotoSans-Bold.ttf"), fontWeight: 700 },
    ],
  });
  // Names, GSTINs and invoice numbers must never be split with a hyphen.
  Font.registerHyphenationCallback((word) => [word]);
  registered = true;
}

export type PdfDocument = ReactElement<DocumentProps>;

export async function renderPdf(document: PdfDocument): Promise<Buffer> {
  registerFonts();
  return renderToBuffer(document);
}

/** Image formats PDF documents can embed (react-pdf reads PNG and JPEG only). */
export function pdfImageFormat(mime: string): "png" | "jpg" | null {
  if (mime === "image/png") return "png";
  if (mime === "image/jpeg") return "jpg";
  return null;
}
