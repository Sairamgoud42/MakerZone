/**
 * The platform's GST tax invoice for a subscription payment, or its credit
 * note for a refund (Task 9.5), on A4.
 *
 * Everything printed comes from the document's snapshots (seller, buyer,
 * lines, amounts), so a reprint always matches what was issued.
 */
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";

import { addressLines, amountInWords, formatAmount, gstStateName } from "@/modules/core";
import { PDF_FONT_FAMILIES, type PdfDocument } from "@/services/pdf";

import type { SubscriptionInvoice } from "../services/invoices";

const INK = "#111827";
const MUTED = "#6b7280";
const RULE = "#d1d5db";
const SHADE = "#f3f4f6";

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
  // Line height on the content, not the page (see the business invoice).
  body: { fontSize: 9, lineHeight: 1.35 },
  accentBar: { position: "absolute", top: 0, left: 0, right: 0, height: 4, backgroundColor: INK },
  header: { flexDirection: "row", justifyContent: "space-between", columnGap: 24 },
  seller: { flex: 1, rowGap: 1 },
  sellerName: { fontSize: 13, lineHeight: 1.25, fontWeight: 700, marginBottom: 2 },
  meta: { width: 220, rowGap: 2 },
  title: { fontSize: 14, lineHeight: 1.25, fontWeight: 700, textAlign: "right", marginBottom: 4 },
  metaRow: { flexDirection: "row", justifyContent: "space-between", columnGap: 8 },
  label: { color: MUTED },
  billTo: { marginTop: 16, rowGap: 1 },
  caption: { fontSize: 7, fontWeight: 700, color: MUTED, letterSpacing: 0.6, marginBottom: 2 },
  bold: { fontWeight: 700 },
  table: { marginTop: 16 },
  tableHead: {
    flexDirection: "row",
    backgroundColor: SHADE,
    borderBottomWidth: 1,
    borderBottomColor: INK,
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
  signature: { marginTop: 28, alignItems: "flex-end" },
  signLine: { marginTop: 32, paddingTop: 3, borderTopWidth: 0.5, width: 160, textAlign: "center" },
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

// Issue dates are calendar dates; payment and period times are shown in India.
const CALENDAR = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" });
const INDIA = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "Asia/Kolkata" });
const formatIssueDate = (isoDate: string) =>
  CALENDAR.format(new Date(`${isoDate.slice(0, 10)}T00:00:00Z`));
const formatMoment = (iso: string) => INDIA.format(new Date(iso));

const formatRate = (rate: number) => `${Number(rate.toFixed(2))}%`;

const METHOD: Record<string, string> = {
  upi: "UPI",
  card: "card",
  netbanking: "netbanking",
  wallet: "wallet",
  emandate: "bank mandate",
  nach: "bank mandate",
};

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.metaRow}>
      <Text style={s.label}>{label}</Text>
      <Text style={s.right}>{value}</Text>
    </View>
  );
}

function Totals({ doc }: { doc: SubscriptionInvoice }) {
  const half = formatRate(doc.taxRate / 2);
  const rows: [string, string][] = [["Taxable value", formatAmount(doc.subtotal)]];
  if (doc.supply === "inter") {
    rows.push([`IGST ${formatRate(doc.taxRate)}`, formatAmount(doc.igst)]);
  } else {
    rows.push([`CGST ${half}`, formatAmount(doc.cgst)], [`SGST ${half}`, formatAmount(doc.sgst)]);
  }
  return (
    <View style={s.totals}>
      {rows.map(([label, value]) => (
        <View key={label} style={s.totalRow}>
          <Text style={s.label}>{label}</Text>
          <Text>{value}</Text>
        </View>
      ))}
      <View style={s.grandTotal}>
        <Text>{doc.kind === "credit_note" ? "Total credited" : "Total"}</Text>
        <Text>
          {doc.currency === "INR" ? "₹" : `${doc.currency} `}
          {formatAmount(doc.total)}
        </Text>
      </View>
    </View>
  );
}

/** What happened to the money: paid (invoice) or sent back (credit note). */
function settlement(doc: SubscriptionInvoice): string | null {
  if (doc.kind === "credit_note") {
    return doc.refundedAt
      ? `Refunded on ${formatMoment(doc.refundedAt)} to the account the payment came from.`
      : "Refunded to the account the payment came from.";
  }
  if (!doc.payment) return null;
  const method = doc.payment.method
    ? ` by ${METHOD[doc.payment.method] ?? doc.payment.method}`
    : "";
  return `Paid on ${formatMoment(doc.payment.paidAt)}${method} (payment ${doc.payment.reference}). Nothing is due.`;
}

export function SubscriptionInvoiceDocument({ doc }: { doc: SubscriptionInvoice }) {
  const credit = doc.kind === "credit_note";
  const title = credit ? "Credit note" : "Tax invoice";
  const { seller, buyer } = doc;
  const words = amountInWords(doc.total, doc.currency);
  const sellerContact = [seller.email, seller.phone].filter(Boolean).join(" · ");
  const buyerContact = [buyer.email, buyer.phone].filter(Boolean).join(" · ");
  const paid = settlement(doc);

  return (
    <Document
      title={`${title} ${doc.number}`}
      author={seller.legalName}
      subject={title}
      creator="MakerZone"
      producer="MakerZone"
      language="en-IN"
    >
      <Page size="A4" style={s.page}>
        <View style={s.accentBar} fixed />

        <View style={s.body}>
          <View style={s.header}>
            <View style={s.seller}>
              <Text style={s.sellerName}>{seller.legalName}</Text>
              <Text>{seller.address}</Text>
              {sellerContact ? <Text>{sellerContact}</Text> : null}
              <Text style={s.bold}>GSTIN {seller.gstin}</Text>
            </View>
            <View style={s.meta}>
              <Text style={s.title}>{title.toUpperCase()}</Text>
              <MetaRow label={credit ? "Credit note no." : "Invoice no."} value={doc.number} />
              <MetaRow label="Date" value={formatIssueDate(doc.issueDate)} />
              {doc.against && (
                <>
                  <MetaRow label="Against invoice" value={doc.against.number} />
                  <MetaRow label="Invoice date" value={formatIssueDate(doc.against.issueDate)} />
                </>
              )}
              <MetaRow
                label="Place of supply"
                value={`${gstStateName(doc.placeOfSupply)} (${doc.placeOfSupply})`}
              />
              <MetaRow label="Reverse charge" value="No" />
            </View>
          </View>

          <View style={s.billTo}>
            <Text style={s.caption}>BILL TO</Text>
            <Text style={s.bold}>{buyer.name}</Text>
            {addressLines(buyer.address).map((line) => (
              <Text key={line}>{line}</Text>
            ))}
            {buyerContact ? <Text>{buyerContact}</Text> : null}
            {doc.buyerGstin ? <Text>GSTIN {doc.buyerGstin}</Text> : null}
          </View>

          <View style={s.table}>
            <View style={s.tableHead} fixed>
              <Text style={[s.cell, { width: 18 }]}>#</Text>
              <Text style={[s.cell, { flex: 1 }]}>Description</Text>
              <Text style={[s.cell, { width: 50 }]}>SAC</Text>
              <Text style={[s.cell, s.right, { width: 80 }]}>Taxable value</Text>
            </View>
            {doc.lines.map((line, index) => (
              <View key={index} style={s.row} wrap={false}>
                <Text style={[s.cell, { width: 18 }]}>{index + 1}</Text>
                <View style={[s.cell, { flex: 1 }]}>
                  <Text>{line.description}</Text>
                  {index === 0 && doc.periodStart && doc.periodEnd ? (
                    <Text style={s.small}>
                      For {formatMoment(doc.periodStart)} to {formatMoment(doc.periodEnd)}
                    </Text>
                  ) : null}
                </View>
                <Text style={[s.cell, { width: 50 }]}>{doc.sacCode}</Text>
                <Text style={[s.cell, s.right, { width: 80 }]}>{formatAmount(line.amount)}</Text>
              </View>
            ))}
          </View>
          <Text style={s.note}>Amounts in {doc.currency === "INR" ? "₹" : doc.currency}.</Text>

          <View style={s.summary} wrap={false}>
            <View style={s.words}>
              {words ? (
                <View>
                  <Text style={s.caption}>AMOUNT IN WORDS</Text>
                  <Text>{words}</Text>
                </View>
              ) : null}
              {paid ? <Text>{paid}</Text> : null}
            </View>
            <Totals doc={doc} />
          </View>

          <View style={s.signature} wrap={false}>
            <Text>For {seller.legalName}</Text>
            <Text style={s.signLine}>Authorised signatory</Text>
          </View>
        </View>

        <Text style={s.pageFooterLeft} fixed>
          {doc.number} · This is a computer-generated {title.toLowerCase()}.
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

export function subscriptionInvoiceDocument(doc: SubscriptionInvoice): PdfDocument {
  return <SubscriptionInvoiceDocument doc={doc} />;
}
