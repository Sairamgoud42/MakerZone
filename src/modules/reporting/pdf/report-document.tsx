/**
 * A report as a PDF (FR-RPT-07): the same tables as the Excel download, on
 * A4 (landscape when a table is wide), with the business's name, the report,
 * its dates and branches on top and page numbers below. Amounts are written
 * in the business's currency, counts with Indian digit grouping.
 *
 * No MakerZone branding: businesses on white label send these on as their own.
 */
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";

import { formatMoney } from "@/modules/core";
import { PDF_FONT_FAMILIES, type PdfDocument } from "@/services/pdf";

import type { ReportColumnKind, ReportSheet } from "../services/reports";

export interface ReportPdfHeading {
  businessName: string;
  /** "Sales report" */
  title: string;
  /** "1 – 31 December 2026" */
  period: string;
  /** "All branches", or the branch's name. */
  scope: string;
  /** "31 December 2026, 3:15 pm" */
  generated: string;
  currency: string;
}

/** Rows per table in a PDF; the Excel download has every row. */
export const PDF_MAX_ROWS = 1000;

const INK = "#111827";
const MUTED = "#6b7280";
const RULE = "#d1d5db";
const SHADE = "#f3f4f6";

const s = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT_FAMILIES,
    fontFeatureSettings: { liga: false },
    fontSize: 8.5,
    color: INK,
    paddingTop: 32,
    paddingHorizontal: 32,
    paddingBottom: 48,
  },
  // Line height on the content, not the page: see invoice-document.tsx.
  body: { lineHeight: 1.35 },
  header: { flexDirection: "row", justifyContent: "space-between", columnGap: 24 },
  business: { fontSize: 13, lineHeight: 1.25, fontWeight: 700 },
  title: { fontSize: 13, lineHeight: 1.25, fontWeight: 700, textAlign: "right" },
  meta: { color: MUTED },
  metaRight: { color: MUTED, textAlign: "right" },
  section: { marginTop: 16 },
  caption: { fontSize: 10, fontWeight: 700, marginBottom: 4 },
  head: { flexDirection: "row", backgroundColor: SHADE, borderBottomWidth: 1, fontWeight: 700 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: RULE },
  total: { flexDirection: "row", borderTopWidth: 1, fontWeight: 700 },
  cell: { paddingVertical: 3, paddingHorizontal: 3 },
  first: { flex: 2.2 },
  other: { flex: 1, textAlign: "right" },
  empty: { color: MUTED, paddingVertical: 4 },
  note: { marginTop: 3, fontSize: 7, color: MUTED },
  footerLeft: { position: "absolute", bottom: 22, left: 32, fontSize: 7, color: MUTED },
  // Full width: render-prop text is measured before it has content.
  footerRight: {
    position: "absolute",
    bottom: 22,
    left: 32,
    right: 32,
    textAlign: "right",
    fontSize: 7,
    color: MUTED,
  },
});

const GROUPED = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

/** A cell as text, by its column's kind; blank stays blank. */
export function formatReportCell(
  value: string | number | null | undefined,
  kind: ReportColumnKind,
  currency: string,
): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "string") return value;
  switch (kind) {
    case "money":
      return formatMoney(value, currency);
    case "percent":
      return `${GROUPED.format(value)}%`;
    case "count":
    case "hours":
      return GROUPED.format(value);
    case "text":
      return String(value);
  }
}

function Table({ sheet, currency }: { sheet: ReportSheet; currency: string }) {
  const [header, ...all] = sheet.rows;
  const totalRow = sheet.total && all.length > 0 ? all[all.length - 1] : null;
  const body = totalRow ? all.slice(0, -1) : all;
  const rows = body.slice(0, PDF_MAX_ROWS);
  const kind = (i: number): ReportColumnKind => sheet.kinds[i] ?? "text";
  const cells = (row: readonly (string | number | null | undefined)[]) =>
    row.map((value, i) => (
      <Text key={i} style={[s.cell, i === 0 ? s.first : s.other]}>
        {formatReportCell(value, kind(i), currency)}
      </Text>
    ));

  return (
    <View style={s.section}>
      <Text style={s.caption}>{sheet.name}</Text>
      <View style={s.head} fixed>
        {header.map((label, i) => (
          <Text key={i} style={[s.cell, i === 0 ? s.first : s.other]}>
            {label}
          </Text>
        ))}
      </View>
      {rows.length === 0 && <Text style={s.empty}>Nothing in this period.</Text>}
      {rows.map((row, r) => (
        <View key={r} style={s.row} wrap={false}>
          {cells(row)}
        </View>
      ))}
      {totalRow && (
        <View style={s.total} wrap={false}>
          {cells(totalRow)}
        </View>
      )}
      {body.length > PDF_MAX_ROWS && (
        <Text style={s.note}>
          The first {GROUPED.format(PDF_MAX_ROWS)} of {GROUPED.format(body.length)} rows. The Excel
          download has them all.
        </Text>
      )}
    </View>
  );
}

export function reportDocument(heading: ReportPdfHeading, sheets: ReportSheet[]): PdfDocument {
  const wide = sheets.some((sheet) => (sheet.rows[0]?.length ?? 0) > 6);
  return (
    <Document
      title={`${heading.title}, ${heading.period}`}
      author={heading.businessName}
      creator={heading.businessName}
      producer={heading.businessName}
    >
      <Page size="A4" orientation={wide ? "landscape" : "portrait"} style={s.page}>
        <View style={s.body}>
          <View style={s.header}>
            <View>
              <Text style={s.business}>{heading.businessName}</Text>
              <Text style={s.meta}>{heading.scope}</Text>
            </View>
            <View>
              <Text style={s.title}>{heading.title}</Text>
              <Text style={s.metaRight}>{heading.period}</Text>
              <Text style={s.metaRight}>Generated {heading.generated}</Text>
            </View>
          </View>
          {sheets.map((sheet) => (
            <Table key={sheet.name} sheet={sheet} currency={heading.currency} />
          ))}
        </View>
        <Text style={s.footerLeft} fixed>
          {heading.businessName} · {heading.title} · {heading.period}
        </Text>
        <Text
          style={s.footerRight}
          fixed
          render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
        />
      </Page>
    </Document>
  );
}
