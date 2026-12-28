import Link from "next/link";

import { formatMoney } from "@/modules/core";
import {
  CUSTOMER_MEMBERSHIP_STATUS_LABELS,
  describeRemaining,
  type CustomerMembership,
  type MembershipUse,
} from "@/modules/salon";

const DAY = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const day = (iso: string) => DAY.format(new Date(`${iso}T00:00:00Z`));

/** "1 session of Facial used" / "₹1,000 given back" */
function describeUse(use: MembershipUse, money: (n: number) => string): string {
  const what =
    use.amount !== null
      ? money(use.amount)
      : `${use.sessions} ${use.sessions === 1 ? "session" : "sessions"} of ${use.service}`;
  return `${what} ${use.entry === "redeemed" ? "used" : "given back"}`;
}

/** What the customer paid for before: what is left, until when, and every use (Task 11.2). */
export function CustomerMemberships({
  memberships,
  currency,
  timeZone,
}: {
  memberships: readonly CustomerMembership[];
  currency: string;
  timeZone: string;
}) {
  const money = (n: number) => formatMoney(n, currency);
  const when = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone });
  if (memberships.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        None yet. Sell one from New bill, with this customer on the bill.
      </p>
    );
  }
  return (
    <ul aria-label="Memberships" className="flex flex-col divide-y text-sm">
      {memberships.map((m) => (
        <li key={m.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-medium">{m.name}</span>
            <span className={m.status === "active" ? "font-medium" : "text-muted-foreground"}>
              {CUSTOMER_MEMBERSHIP_STATUS_LABELS[m.status]}
            </span>
          </div>
          <span>{describeRemaining(m, money)}</span>
          <span className="text-muted-foreground">
            Sold {day(m.startsOn)}
            {m.invoice && (
              <>
                {" on "}
                <Link href={`/invoices/${m.invoice.id}`} className="font-mono hover:underline">
                  {m.invoice.invoiceNumber}
                </Link>
              </>
            )}{" "}
            · until {day(m.expiresOn)}
          </span>
          {m.status === "unpaid" && (
            <span className="text-muted-foreground">
              It can be used once its invoice is paid in full.
            </span>
          )}
          {m.uses.length > 0 && (
            <details>
              <summary className="cursor-pointer text-muted-foreground">
                {m.uses.length === 50 ? "Last 50 uses" : "Uses"}
              </summary>
              <ul className="mt-1 flex flex-col gap-1 pl-3">
                {m.uses.map((u) => (
                  <li key={u.id} className="flex flex-wrap gap-x-2">
                    <span className="text-muted-foreground">{when.format(new Date(u.at))}</span>
                    <span>{describeUse(u, money)}</span>
                    {u.invoice && (
                      <Link
                        href={`/invoices/${u.invoice.id}`}
                        className="font-mono text-muted-foreground hover:underline"
                      >
                        {u.invoice.invoiceNumber}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
