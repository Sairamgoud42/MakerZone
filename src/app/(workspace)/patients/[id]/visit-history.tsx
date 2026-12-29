"use client";

import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/query";
import { APPOINTMENT_STATUS_LABEL } from "@/modules/appointments";
import {
  CONSULTATION_KIND_LABELS,
  type Visit,
  type VisitHistory as History,
} from "@/modules/clinic";
import { INVOICE_STATUS_LABELS, formatMoney } from "@/modules/core";

/** The patient's visits with their bills, latest first (FR-CLN-03); "Show earlier" loads more. */
export function VisitHistory({
  tenantId,
  patientId,
  initial,
  currency,
  timeZone,
}: {
  tenantId: string;
  patientId: string;
  initial: History;
  currency: string;
  timeZone: string;
}) {
  const [visits, setVisits] = useState(initial.data);
  const [next, setNext] = useState(initial.next);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const loadEarlier = async () => {
    if (!next) return;
    setLoading(true);
    setProblem(null);
    try {
      const page = await apiFetch<History>(
        `/api/v1/patients/${patientId}/visits?${new URLSearchParams(next)}`,
        { headers: { "x-tenant-id": tenantId } },
      );
      setVisits((shown) => [...shown, ...page.data]);
      setNext(page.next);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The earlier visits didn't load.");
    } finally {
      setLoading(false);
    }
  };

  if (visits.length === 0) {
    return <p className="text-sm text-muted-foreground">No visits yet.</p>;
  }
  const when = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col" aria-label="Visits">
        {visits.map((visit) => (
          <li
            key={`${visit.kind}-${visit.id}`}
            className="flex flex-col gap-0.5 border-l-2 py-2 pl-4 text-sm"
          >
            <span className="text-xs text-muted-foreground">
              <time dateTime={visit.at}>{when.format(new Date(visit.at))}</time> ·{" "}
              {visit.branchName}
              {visit.kind === "appointment" && (
                <> · {visit.upcoming ? "Upcoming" : APPOINTMENT_STATUS_LABEL[visit.status]}</>
              )}
            </span>
            <ul>
              {visit.services.map((s, i) => (
                <li key={i}>
                  <span className="font-medium">{s.name}</span>
                  {s.staffName && <> with {s.staffName}</>}
                  {s.consultation && (
                    <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {CONSULTATION_KIND_LABELS[s.consultation]}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <Bill visit={visit} currency={currency} />
          </li>
        ))}
      </ol>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      {next && (
        <div>
          <Button variant="outline" size="sm" disabled={loading} onClick={loadEarlier}>
            {loading ? "Loading…" : "Show earlier"}
          </Button>
        </div>
      )}
    </div>
  );
}

function Bill({ visit, currency }: { visit: Visit; currency: string }) {
  const { bill } = visit;
  if (!bill) {
    return visit.kind === "appointment" && visit.status === "completed" && visit.seesBills ? (
      <p className="text-amber-700 dark:text-amber-400">Not billed</p>
    ) : null;
  }
  return (
    <p>
      <Link href={`/invoices/${bill.id}`} className="hover:underline">
        Invoice {bill.invoiceNumber}
      </Link>{" "}
      for {formatMoney(bill.grandTotal, currency)}
      <span className="text-muted-foreground">
        {" · "}
        {INVOICE_STATUS_LABELS[bill.status]}
        {bill.status === "partially_paid" &&
          `, ${formatMoney(bill.grandTotal - bill.amountPaid, currency)} due`}
      </span>
    </p>
  );
}
