import Link from "next/link";

import { FEEDBACK_RATING_LABEL, stars, type Feedback } from "@/modules/crm";

const day = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(new Date(iso));

/** Customers' answers, latest first (Task 11.7). */
export function FeedbackList({
  items,
  timeZone,
  showCustomer = true,
}: {
  items: Feedback[];
  timeZone: string;
  showCustomer?: boolean;
}) {
  return (
    <ul className="flex flex-col gap-3" aria-label="Feedback">
      {items.map((f) => (
        <li key={f.id} className="flex flex-col gap-1 rounded-xl border bg-card p-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p>
              <span className="text-base text-primary" aria-hidden="true">
                {stars(f.rating)}
              </span>
              <span className="sr-only">{f.rating} out of 5</span>{" "}
              <span className="text-muted-foreground">{FEEDBACK_RATING_LABEL[f.rating]}</span>
              {showCustomer && (
                <>
                  {" · "}
                  <Link href={`/customers/${f.customerId}`} className="font-medium hover:underline">
                    {f.customerName}
                  </Link>
                </>
              )}
            </p>
            <time dateTime={f.submittedAt} className="text-xs text-muted-foreground">
              {day(f.submittedAt, timeZone)}
            </time>
          </div>
          {f.comment && <p className="whitespace-pre-wrap">{f.comment}</p>}
          <p className="text-xs text-muted-foreground">
            {f.services ?? "Visit"} at {f.branchName}, {day(f.visitAt, timeZone)}
          </p>
        </li>
      ))}
    </ul>
  );
}
