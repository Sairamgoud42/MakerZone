"use client";

import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/query";
import { APPOINTMENT_STATUS_LABEL } from "@/modules/appointments";
import { INVOICE_STATUS_LABELS, formatMoney } from "@/modules/core";
import type { CustomerTimeline, TimelineItem } from "@/modules/crm";
import type { CustomerSource } from "@/modules/customers";

const ADDED: Record<CustomerSource, string> = {
  manual: "Added by your team",
  import: "Imported",
  booking: "Booked online for the first time",
  store: "Ordered online for the first time",
  pos: "Added at the billing counter",
};

/** "14 Dec 2026", or with the time "Mon, 14 Dec 2026, 10:00 am". */
function formatWhen(iso: string, timeZone: string, withTime: boolean) {
  const at = new Date(iso);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-IN", { ...options, timeZone }).format(at);
  const day = part({ day: "numeric", month: "short", year: "numeric" });
  if (!withTime) return day;
  return `${part({ weekday: "short" })}, ${day}, ${part({ hour: "numeric", minute: "2-digit" })}`;
}

/**
 * The customer's appointments, invoices and when they were added, latest
 * first (FR-CRM-04); "Show earlier" loads the page before.
 */
export function CustomerHistory({
  tenantId,
  customerId,
  initial,
  currency,
  timeZone,
}: {
  tenantId: string;
  customerId: string;
  initial: CustomerTimeline;
  currency: string;
  timeZone: string;
}) {
  const [items, setItems] = useState(initial.data);
  const [next, setNext] = useState(initial.next);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const loadEarlier = async () => {
    if (!next) return;
    setLoading(true);
    setProblem(null);
    try {
      const params = new URLSearchParams({ before: next.before, beforeId: next.beforeId });
      const page = await apiFetch<CustomerTimeline>(
        `/api/v1/customers/${customerId}/timeline?${params}`,
        { headers: { "x-tenant-id": tenantId } },
      );
      setItems((shown) => [...shown, ...page.data]);
      setNext(page.next);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The earlier history didn't load.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col" aria-label="History">
        {items.map((item) => (
          <li
            key={`${item.kind}-${item.id}`}
            className="flex flex-col gap-0.5 border-l-2 py-2 pl-4 text-sm"
          >
            <time dateTime={item.at} className="text-xs text-muted-foreground">
              {formatWhen(item.at, timeZone, item.kind === "appointment")}
            </time>
            <Entry item={item} currency={currency} />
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

function Entry({ item, currency }: { item: TimelineItem; currency: string }) {
  switch (item.kind) {
    case "appointment": {
      const services = item.services
        .map((s) => (s.staffName ? `${s.name} with ${s.staffName}` : s.name))
        .join(", ");
      return (
        <p>
          <span className="font-medium">{services || "Appointment"}</span> at {item.branchName}
          <span className="text-muted-foreground">
            {" · "}
            {item.upcoming ? "Upcoming" : APPOINTMENT_STATUS_LABEL[item.status]}
          </span>
        </p>
      );
    }
    case "invoice":
      return (
        <p>
          <Link href={`/invoices/${item.id}`} className="font-medium hover:underline">
            Invoice {item.invoiceNumber}
          </Link>{" "}
          for {formatMoney(item.grandTotal, currency)} at {item.branchName}
          <span className="text-muted-foreground">
            {" · "}
            {INVOICE_STATUS_LABELS[item.status]}
            {item.status === "partially_paid" &&
              `, ${formatMoney(item.grandTotal - item.amountPaid, currency)} due`}
          </span>
        </p>
      );
    case "customer_added":
      return <p className="text-muted-foreground">{ADDED[item.source]}</p>;
  }
}
