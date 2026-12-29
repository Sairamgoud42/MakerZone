/**
 * The PDF invoice (Task 6.9): a GST tax invoice or a bill of supply on A4.
 *
 * Everything printed comes from the invoice's own snapshots (seller, buyer,
 * lines, totals), so a reprint always matches what was issued, even after
 * the business or the customer changes. Branding adds the logo, an accent
 * colour (decoration only, so any colour stays readable) and the footer.
 */
// Renamed: the lint rule for next/image (alt text) would match <Image>; PDF images take no alt.
import { Document, Image as PdfImage, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { ReactElement } from "react";

import { PDF_FONT_FAMILIES, type PdfDocument } from "@/services/pdf";

import {
  addressLines,
  amountInWords,
  formatAmount,
  gstStateName,
  taxSummary,
} from "../invoice-format";
import type { Invoice, InvoiceLine } from "../services/invoices";

export interface InvoicePdfBranding {
  /** #rrggbb for the rule at the top of each page and under the table header. */
  accentColour: string | null;
  /** The business's own text at the end: terms, bank details, thanks. */
  footer: string | null;
  logo: { data: Buffer; format: "png" | "jpg" } | null;
}

const INK = "#111827";
const MUTED = "#6b7280";
const RULE = "#d1d5db";
const SHADE = "#f3f4f6";
const DANGER = "#b91c1c";

const s = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT_FAMILIES,
    // No "ff"/"fi" ligatures: copied or searched text keeps every letter.
    fontFeatureSettings: { liga: false },
    fontSize: 9,
    color: INK,
    paddingTop: 36,
    paddingHorizontal: 36,
    paddingBottom: 56,
  },
  // Line height on the content, not the page: inherited by the page-number
  // text (a render prop), it stops that text from being drawn. A unitless
  // line height is resolved against this element's font size, and the
  // result (≈12pt) is what the text inside inherits.
  body: { fontSize: 9, lineHeight: 1.35 },
  accentBar: { position: "absolute", top: 0, left: 0, right: 0, height: 4 },
  watermark: {
    position: "absolute",
    top: 360,
    left: 0,
    right: 0,
    textAlign: "center",
    fontSize: 80,
    fontWeight: 700,
    color: DANGER,
    opacity: 0.12,
    transform: "rotate(-30deg)",
  },
  header: { flexDirection: "row", justifyContent: "space-between", columnGap: 24 },
  seller: { flex: 1, rowGap: 1 },
  logo: { maxHeight: 48, maxWidth: 160, objectFit: "contain", marginBottom: 6 },
  sellerName: { fontSize: 13, lineHeight: 1.25, fontWeight: 700, marginBottom: 2 },
  meta: { width: 200, rowGap: 2 },
  title: { fontSize: 14, lineHeight: 1.25, fontWeight: 700, textAlign: "right", marginBottom: 4 },
  metaRow: { flexDirection: "row", justifyContent: "space-between", columnGap: 8 },
  label: { color: MUTED },
  cancelled: {
    marginTop: 12,
    padding: 6,
    borderWidth: 1,
    borderColor: DANGER,
    color: DANGER,
  },
  billTo: { marginTop: 16, rowGap: 1 },
  caption: { fontSize: 7, fontWeight: 700, color: MUTED, letterSpacing: 0.6, marginBottom: 2 },
  bold: { fontWeight: 700 },
  table: { marginTop: 16 },
  tableHead: {
    flexDirection: "row",
    backgroundColor: SHADE,
    borderBottomWidth: 1,
    fontWeight: 700,
  },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: RULE },
  cell: { paddingVertical: 4, paddingHorizontal: 3 },
  right: { textAlign: "right" },
  small: { fontSize: 7, color: MUTED },
  note: { marginTop: 4, fontSize: 7, color: MUTED, textAlign: "right" },
  summary: { flexDirection: "row", justifyContent: "space-between", columnGap: 24, marginTop: 12 },
  words: { flex: 1, rowGap: 8 },
  totals: { width: 220 },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  grandTotal: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 2,
    paddingVertical: 4,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    fontSize: 11,
    fontWeight: 700,
  },
  section: { marginTop: 14 },
  signature: { marginTop: 28, alignItems: "flex-end" },
  signLine: { marginTop: 32, paddingTop: 3, borderTopWidth: 0.5, width: 160, textAlign: "center" },
  footerText: { marginTop: 18, fontSize: 8, color: MUTED },
  pageFooterLeft: { position: "absolute", bottom: 24, left: 36, fontSize: 7, color: MUTED },
  // Full width: render-prop text is measured before it has content.
  pageFooterRight: {
    position: "absolute",
    bottom: 24,
    left: 36,
    right: 36,
    textAlign: "right",
    fontSize: 7,
    color: MUTED,
  },
});

const DATE = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" });
const formatDate = (isoDate: string) => DATE.format(new Date(`${isoDate.slice(0, 10)}T00:00:00Z`));

const formatQty = (qty: number) =>
  Number.isInteger(qty) ? String(qty) : qty.toLocaleString("en-IN", { maximumFractionDigits: 3 });

const formatRate = (rate: number) => `${Number(rate.toFixed(2))}%`;

interface Column {
  label: string;
  /** Fixed width in points; the item column takes the rest. */
  width?: number;
  right?: boolean;
  /** Text, or elements of its own (two-line cells). */
  cell: (line: InvoiceLine) => string | number | ReactElement;
}

function columns(invoice: Invoice, taxed: boolean): Column[] {
  const hasHsn = invoice.lines.some((l) => l.hsnSac);
  const hasDiscount = invoice.lines.some((l) => l.discount > 0);
  const cols: (Column | false)[] = [
    { label: "#", width: 18, cell: (l) => l.position },
    { label: "Item", cell: (l) => l.description },
    hasHsn && { label: "HSN/SAC", width: 50, cell: (l) => l.hsnSac ?? "" },
    { label: "Qty", width: 34, right: true, cell: (l) => formatQty(l.qty) },
    {
      label: "Rate",
      width: 62,
      right: true,
      cell: (l) => (
        <>
          <Text>{formatAmount(l.unitPrice)}</Text>
          {taxed && l.priceIncludesTax && <Text style={s.small}>incl. GST</Text>}
        </>
      ),
    },
    hasDiscount && {
      label: "Discount",
      width: 54,
      right: true,
      cell: (l) => (l.discount > 0 ? formatAmount(l.discount) : ""),
    },
    taxed && {
      label: "Taxable",
      width: 62,
      right: true,
      cell: (l) => formatAmount(l.taxableValue),
    },
    taxed && {
      label: "GST",
      width: 58,
      right: true,
      cell: (l) => (
        <>
          <Text>{formatAmount(l.cgst + l.sgst + l.igst + l.cess)}</Text>
          <Text style={s.small}>
            {formatRate(l.taxRate)}
            {l.cessRate > 0 ? ` + ${formatRate(l.cessRate)} cess` : ""}
          </Text>
        </>
      ),
    },
    { label: "Amount", width: 66, right: true, cell: (l) => formatAmount(l.lineTotal) },
  ];
  return cols.filter((c): c is Column => c !== false);
}

const cellStyle = (col: Column) => [
  s.cell,
  col.width ? { width: col.width } : { flex: 1 },
  ...(col.right ? [s.right] : []),
];

function Items({ invoice, taxed, accent }: { invoice: Invoice; taxed: boolean; accent: string }) {
  const cols = columns(invoice, taxed);
  return (
    <View style={s.table}>
      <View style={[s.tableHead, { borderBottomColor: accent }]} fixed>
        {cols.map((c) => (
          <Text key={c.label} style={cellStyle(c)}>
            {c.label}
          </Text>
        ))}
      </View>
      {invoice.lines.map((line) => (
        <View key={line.position} style={s.row} wrap={false}>
          {cols.map((c) => {
            const value = c.cell(line);
            return (
              <View key={c.label} style={cellStyle(c)}>
                {typeof value === "object" ? value : <Text>{value}</Text>}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function TaxSummary({ invoice }: { invoice: Invoice }) {
  const rows = taxSummary(invoice.lines);
  const inter = invoice.supply === "inter";
  const hasCess = rows.some((r) => r.cess > 0);
  const head = ["GST rate", "Taxable value", ...(inter ? ["IGST"] : ["CGST", "SGST"])];
  if (hasCess) head.push("Cess");
  head.push("Total tax");
  return (
    <View style={s.section} wrap={false}>
      <Text style={s.caption}>GST SUMMARY</Text>
      <View style={[s.tableHead, { borderBottomColor: RULE }]}>
        {head.map((h, i) => (
          <Text key={h} style={[s.cell, { flex: 1 }, ...(i > 0 ? [s.right] : [])]}>
            {h}
          </Text>
        ))}
      </View>
      {rows.map((r) => {
        const cells = [
          `${formatRate(r.taxRate)}${r.cessRate > 0 ? ` + ${formatRate(r.cessRate)} cess` : ""}`,
          formatAmount(r.taxableValue),
          ...(inter ? [formatAmount(r.igst)] : [formatAmount(r.cgst), formatAmount(r.sgst)]),
          ...(hasCess ? [formatAmount(r.cess)] : []),
          formatAmount(r.totalTax),
        ];
        return (
          <View key={`${r.taxRate}|${r.cessRate}`} style={s.row}>
            {cells.map((c, i) => (
              <Text key={i} style={[s.cell, { flex: 1 }, ...(i > 0 ? [s.right] : [])]}>
                {c}
              </Text>
            ))}
          </View>
        );
      })}
    </View>
  );
}

function Totals({ invoice }: { invoice: Invoice }) {
  const rows: [string, string][] = [];
  if (invoice.discountTotal > 0) {
    rows.push([
      `Discount (${formatRate(invoice.discountPercent)})`,
      `-${formatAmount(invoice.discountTotal)}`,
    ]);
  }
  rows.push(["Taxable value", formatAmount(invoice.subtotal)]);
  if (invoice.supply === "inter") rows.push(["IGST", formatAmount(invoice.igstTotal)]);
  if (invoice.supply === "intra") {
    rows.push(["CGST", formatAmount(invoice.cgstTotal)], ["SGST", formatAmount(invoice.sgstTotal)]);
  }
  if (invoice.cessTotal > 0) rows.push(["Cess", formatAmount(invoice.cessTotal)]);
  if (invoice.roundOff !== 0) {
    rows.push(["Round-off", `${invoice.roundOff > 0 ? "+" : ""}${formatAmount(invoice.roundOff)}`]);
  }
  const showPaid = invoice.status !== "cancelled" && invoice.amountPaid > 0;
  return (
    <View style={s.totals}>
      {rows.map(([label, value]) => (
        <View key={label} style={s.totalRow}>
          <Text style={s.label}>{label}</Text>
          <Text>{value}</Text>
        </View>
      ))}
      <View style={s.grandTotal}>
        <Text>Total</Text>
        <Text>
          {invoice.currency === "INR" ? "₹" : `${invoice.currency} `}
          {formatAmount(invoice.grandTotal)}
        </Text>
      </View>
      {showPaid && (
        <>
          <View style={s.totalRow}>
            <Text style={s.label}>Paid</Text>
            <Text>{formatAmount(invoice.amountPaid)}</Text>
          </View>
          <View style={s.totalRow}>
            <Text style={s.bold}>Balance due</Text>
            <Text style={s.bold}>
              {formatAmount(Math.max(invoice.grandTotal - invoice.amountPaid, 0))}
            </Text>
          </View>
        </>
      )}
    </View>
  );
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.metaRow}>
      <Text style={s.label}>{label}</Text>
      <Text style={s.right}>{value}</Text>
    </View>
  );
}

export function InvoiceDocument({
  invoice,
  branding,
}: {
  invoice: Invoice;
  branding: InvoicePdfBranding;
}) {
  const taxed = invoice.docType === "tax_invoice";
  const title = taxed ? "Tax invoice" : "Bill of supply";
  const seller = invoice.seller;
  const sellerName = seller.displayName ?? seller.legalName ?? "";
  const legalName = seller.legalName ?? sellerName;
  const accent = branding.accentColour ?? INK;
  const buyer = invoice.billTo;
  const words = amountInWords(invoice.grandTotal, invoice.currency);
  const contact = [seller.phone, seller.email].filter(Boolean).join(" · ");
  const buyerContact = [buyer.phone, buyer.email].filter(Boolean).join(" · ");
  const hasTax = taxed && invoice.taxTotal > 0;

  return (
    <Document
      title={`${title} ${invoice.invoiceNumber}`}
      author={legalName}
      subject={title}
      creator="MakerZone"
      producer="MakerZone"
      language="en-IN"
    >
      <Page size="A4" style={s.page}>
        <View style={[s.accentBar, { backgroundColor: accent }]} fixed />
        {invoice.status === "cancelled" && (
          <Text style={s.watermark} fixed>
            CANCELLED
          </Text>
        )}

        <View style={s.body}>
          <View style={s.header}>
            <View style={s.seller}>
              {branding.logo && <PdfImage src={branding.logo} style={s.logo} />}
              <Text style={s.sellerName}>{sellerName}</Text>
              {legalName !== sellerName && <Text>{legalName}</Text>}
              {seller.branchName ? <Text>{seller.branchName}</Text> : null}
              {addressLines(seller.address).map((line) => (
                <Text key={line}>{line}</Text>
              ))}
              {contact ? <Text>{contact}</Text> : null}
              {seller.gstin ? (
                <Text style={s.bold}>GSTIN {seller.gstin}</Text>
              ) : seller.pan ? (
                <Text>PAN {seller.pan}</Text>
              ) : null}
            </View>
            <View style={s.meta}>
              <Text style={s.title}>{title.toUpperCase()}</Text>
              <MetaRow label="Invoice no." value={invoice.invoiceNumber} />
              <MetaRow label="Date" value={formatDate(invoice.invoiceDate)} />
              {taxed && Boolean(invoice.placeOfSupply) && (
                <MetaRow
                  label="Place of supply"
                  value={`${gstStateName(invoice.placeOfSupply)} (${invoice.placeOfSupply})`}
                />
              )}
              {taxed && <MetaRow label="Reverse charge" value="No" />}
            </View>
          </View>

          {invoice.status === "cancelled" && (
            <Text style={s.cancelled}>
              Cancelled
              {invoice.cancelledAt ? ` on ${formatDate(invoice.cancelledAt)}` : ""}
              {invoice.cancelReason ? `: ${invoice.cancelReason}` : ""}
            </Text>
          )}

          <View style={s.billTo}>
            <Text style={s.caption}>BILL TO</Text>
            <Text style={s.bold}>{buyer.name ?? "Walk-in customer"}</Text>
            {invoice.patientNumber ? <Text>Patient no. {invoice.patientNumber}</Text> : null}
            {addressLines(buyer.address).map((line) => (
              <Text key={line}>{line}</Text>
            ))}
            {buyerContact ? <Text>{buyerContact}</Text> : null}
            {invoice.buyerGstin ? <Text>GSTIN {invoice.buyerGstin}</Text> : null}
          </View>

          <Items invoice={invoice} taxed={taxed} accent={accent} />
          <Text style={s.note}>
            Amounts in {invoice.currency === "INR" ? "₹" : invoice.currency}
            {invoice.invoiceDiscount > 0
              ? `. Includes a bill discount of ${formatAmount(invoice.invoiceDiscount)}, shared across the items before tax`
              : ""}
            {invoice.discountApproved ? ". Discount approved by a manager" : ""}.
          </Text>

          <View style={s.summary} wrap={false}>
            <View style={s.words}>
              {words ? (
                <View>
                  <Text style={s.caption}>AMOUNT IN WORDS</Text>
                  <Text>{words}</Text>
                </View>
              ) : null}
              {!taxed && (
                <Text style={s.small}>
                  The supplier is not registered for GST, so no GST is charged.
                </Text>
              )}
            </View>
            <Totals invoice={invoice} />
          </View>

          {hasTax && <TaxSummary invoice={invoice} />}

          {invoice.notes ? (
            <View style={s.section} wrap={false}>
              <Text style={s.caption}>NOTES</Text>
              <Text>{invoice.notes}</Text>
            </View>
          ) : null}

          {/* Kept together, so the footer text never sits alone on a last page. */}
          <View wrap={false}>
            <View style={s.signature}>
              <Text>For {legalName}</Text>
              <Text style={s.signLine}>Authorised signatory</Text>
            </View>
            {branding.footer ? <Text style={s.footerText}>{branding.footer}</Text> : null}
          </View>
        </View>

        <Text style={s.pageFooterLeft} fixed>
          {invoice.invoiceNumber} · This is a computer-generated {title.toLowerCase()}.
        </Text>
        <Text
          style={s.pageFooterRight}
          fixed
          render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
        />
      </Page>
    </Document>
  );
}

export function invoiceDocument(invoice: Invoice, branding: InvoicePdfBranding): PdfDocument {
  return <InvoiceDocument invoice={invoice} branding={branding} />;
}
