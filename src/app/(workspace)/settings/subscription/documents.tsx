import { FileText } from "lucide-react";

import type { SubscriptionDocumentRef } from "@/modules/subscriptions";

/**
 * A GST invoice or credit note (Task 9.5), opened as a PDF in a new tab. The
 * PDF is a Route Handler, so a plain link (not next/link).
 */
export function DocumentLink({ doc, kind }: { doc: SubscriptionDocumentRef; kind: string }) {
  return (
    <a
      href={`/api/v1/subscription/invoices/${doc.id}/pdf`}
      target="_blank"
      rel="noopener"
      aria-label={`${kind} ${doc.number} (PDF)`}
      className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
    >
      <FileText aria-hidden className="size-3.5" />
      {doc.number}
    </a>
  );
}

const METHOD_LABEL: Record<string, string> = {
  upi: "UPI",
  card: "Card",
  netbanking: "Netbanking",
  wallet: "Wallet",
  emandate: "Bank mandate",
  nach: "Bank mandate",
};

/** How a payment was made, as the provider reports it. */
export const methodLabel = (method: string | null) =>
  method ? (METHOD_LABEL[method] ?? method) : "Online";

/** Where a refund is (subscription_refunds.status). */
export const REFUND_STATUS: Record<string, string> = {
  pending: "Being sent",
  processing: "Being sent",
  processed: "Sent: it reaches your account in 5 to 7 working days",
  failed: "Not sent yet: MakerZone support will be in touch",
};
