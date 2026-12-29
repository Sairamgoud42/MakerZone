"use client";

import { CircleCheck, Download, FileText } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { INVOICE_STATUS_LABELS, formatMoney } from "@/modules/core";
import type { BillCreated } from "@/modules/core/server";

/** After Charge / Save: the number, what was paid, the PDF and the next bill. */
export function BillDone({ bill, onNext }: { bill: BillCreated; onNext: () => void }) {
  const money = (n: number) => formatMoney(n, bill.currency);
  const pdf = `/api/v1/invoices/${bill.id}/pdf`;
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => next.current?.focus(), []);

  return (
    <section
      aria-labelledby="bill-done"
      className="mx-auto flex w-full max-w-md flex-col items-center gap-4 rounded-xl border bg-card p-8 text-center shadow-xs"
    >
      <CircleCheck aria-hidden className="size-10 text-success" />
      <div className="flex flex-col gap-1">
        <h2 id="bill-done" className="font-heading text-xl font-semibold">
          {bill.docType === "tax_invoice" ? "Tax invoice" : "Bill of supply"}{" "}
          <span className="font-mono">{bill.invoiceNumber}</span>
        </h2>
        <p className="text-sm text-muted-foreground">
          {money(bill.grandTotal)} · {INVOICE_STATUS_LABELS[bill.status]}
          {bill.amountPaid > 0 && bill.balance > 0 && ` · ${money(bill.balance)} due`}
        </p>
      </div>
      {bill.paymentError && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/50 p-3 text-sm text-destructive"
        >
          The bill is saved, but the payment wasn&apos;t recorded: {bill.paymentError} Record it
          from the invoice.
        </p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <Button asChild variant="outline">
          <a href={pdf} target="_blank" rel="noopener">
            <FileText aria-hidden />
            View PDF
          </a>
        </Button>
        <Button asChild variant="outline">
          <a href={`${pdf}?download=1`} download>
            <Download aria-hidden />
            Download
          </a>
        </Button>
        <Button asChild variant="outline">
          <Link href={`/invoices/${bill.id}`}>Open invoice</Link>
        </Button>
      </div>
      <Button ref={next} size="lg" className="w-full" onClick={onNext}>
        New bill
      </Button>
    </section>
  );
}
