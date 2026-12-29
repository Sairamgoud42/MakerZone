// Customer feedback (FR-CRM-09, Task 11.7): what customers said after their
// visits, a summary, and whether and when they are asked.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { FEEDBACK_RATINGS, FEEDBACK_RATING_LABEL, listFeedbackQuerySchema } from "@/modules/crm";
import { getFeedbackSettings, listFeedback } from "@/modules/crm/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { FeedbackList } from "./feedback-list";
import { FeedbackSettingsForm } from "./feedback-settings-form";

export const metadata: Metadata = { title: "Customer feedback" };

const href = (rating?: number, page?: number) => {
  const params = new URLSearchParams();
  if (rating) params.set("rating", String(rating));
  if (page && page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/customers/feedback?${query}` : "/customers/feedback";
};

async function FeedbackOverview({ searchParams }: PageProps<"/customers/feedback">) {
  const ctx = await requireWorkspacePage("/customers/feedback");
  if (
    !ctx.enabledModules.has("crm") ||
    !ctx.permissions.has("crm.note.view") ||
    !ctx.permissions.has("core.customer.view")
  ) {
    notFound();
  }
  const search = await searchParams;
  const parsed = listFeedbackQuerySchema.safeParse({ rating: search.rating, page: search.page });
  const query = parsed.success ? parsed.data : listFeedbackQuerySchema.parse({});
  const [settings, feedback, timeZone] = await Promise.all([
    getFeedbackSettings(ctx.client, ctx.tenant.id),
    listFeedback(ctx.client, ctx.tenant.id, query),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const { summary } = feedback;
  const canChange = ctx.tenant.status === "active" && ctx.permissions.has("crm.note.update");
  const pages = Math.max(1, Math.ceil(feedback.total / feedback.pageSize));

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Asking for feedback</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {canChange ? (
            <FeedbackSettingsForm initial={settings} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {settings.enabled
                ? `Customers are asked ${settings.delayHours} ${settings.delayHours === 1 ? "hour" : "hours"} after a completed visit.`
                : "Customers aren't asked for feedback."}
            </p>
          )}
        </CardContent>
      </Card>

      <section aria-labelledby="summary-heading" className="flex flex-col gap-3">
        <h2 id="summary-heading" className="font-heading text-lg font-semibold">
          Summary
        </h2>
        {summary.answered === 0 ? (
          <p className="text-sm text-muted-foreground">
            {summary.asked === 0
              ? "No customer has been asked yet."
              : `${summary.asked} asked, no answers yet.`}
          </p>
        ) : (
          <>
            <p className="text-sm">
              <span className="text-2xl font-semibold">{summary.average?.toFixed(1)}</span> out of 5
              from {summary.answered} {summary.answered === 1 ? "answer" : "answers"}
              {summary.asked > 0 &&
                ` (${Math.round((summary.answered / summary.asked) * 100)}% of ${summary.asked} asked)`}
            </p>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Answers by rating">
              <li>
                <Link
                  href={href()}
                  aria-current={query.rating === undefined ? "page" : undefined}
                  className="underline-offset-4 hover:underline aria-[current=page]:font-semibold"
                >
                  All
                </Link>
              </li>
              {[...FEEDBACK_RATINGS].reverse().map((r) => (
                <li key={r}>
                  <Link
                    href={href(r)}
                    aria-current={query.rating === r ? "page" : undefined}
                    className="underline-offset-4 hover:underline aria-[current=page]:font-semibold"
                  >
                    {r} ★ {FEEDBACK_RATING_LABEL[r]}: {summary.ratings[r - 1]}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {feedback.items.length > 0 ? (
        <FeedbackList items={feedback.items} timeZone={timeZone} />
      ) : (
        summary.answered > 0 && (
          <p className="text-sm text-muted-foreground">No answers with this rating.</p>
        )
      )}
      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
          {query.page > 1 && (
            <Link href={href(query.rating, query.page - 1)} className="underline">
              Newer
            </Link>
          )}
          <span className="text-muted-foreground">
            Page {query.page} of {pages}
          </span>
          {query.page < pages && (
            <Link href={href(query.rating, query.page + 1)} className="underline">
              Older
            </Link>
          )}
        </nav>
      )}
    </>
  );
}

export default function FeedbackPage(props: PageProps<"/customers/feedback">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/customers" className="text-sm text-muted-foreground hover:text-foreground">
        ← Customers
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Customer feedback</h1>
        <p className="text-sm text-muted-foreground">
          How customers rated their visits, from the link they are sent afterwards.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <FeedbackOverview {...props} />
      </Suspense>
    </div>
  );
}
