import Link from "next/link";

import type { UpcomingCustomerDate } from "@/modules/crm";

// The dates are the business's days (YYYY-MM-DD): read and shown as UTC.
const DAY = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

const what = (d: UpcomingCustomerDate) =>
  d.kind === "birthday"
    ? d.years === null
      ? "Birthday"
      : `Turns ${d.years}`
    : d.years === null
      ? "Anniversary"
      : `${d.years} years married`;

/** Birthdays and anniversaries coming up (Task 11.10), today first. */
export function UpcomingDates({ items, today }: { items: UpcomingCustomerDate[]; today: string }) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No birthdays or anniversaries in the next 7 days.
      </p>
    );
  }
  return (
    <ul aria-label="Coming up" className="flex flex-col divide-y text-sm">
      {items.map((d) => (
        <li
          key={`${d.customerId}-${d.kind}-${d.on}`}
          className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2"
        >
          <span className="w-28 shrink-0 text-muted-foreground">
            {d.on === today ? "Today" : DAY.format(new Date(`${d.on}T00:00:00Z`))}
          </span>
          <Link href={`/customers/${d.customerId}`} className="font-medium hover:underline">
            {d.fullName}
          </Link>
          <span>{what(d)}</span>
          {!d.marketingConsent && (
            <span className="text-muted-foreground">No marketing consent: no greeting</span>
          )}
        </li>
      ))}
    </ul>
  );
}
