// Customer feedback (FR-CRM-09, Task 11.7): what customers said after their
// visits, a summary, and whether and when they are asked.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { FilterTabs } from "@/components/shared/filter-tabs";
import { Pagination } from "@/components/shared/pagination";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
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
      <SectionCard title="Asking for feedback">
        {canChange ? (
          <FeedbackSettingsForm initial={settings} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {settings.enabled
              ? `Customers are asked ${settings.delayHours} ${settings.delayHours === 1 ? "hour" : "hours"} after a completed visit.`
              : "Customers aren't asked for feedback."}
          </p>
        )}
      </SectionCard>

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
            <FilterTabs
              label="Answers by rating"
              items={[
                { href: href(), label: "All", current: query.rating === undefined },
                ...[...FEEDBACK_RATINGS].reverse().map((r) => ({
                  href: href(r),
                  label: `${r} ★ ${FEEDBACK_RATING_LABEL[r]}: ${summary.ratings[r - 1]}`,
                  current: query.rating === r,
                })),
              ]}
            />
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
      <Pagination
        page={query.page}
        pages={pages}
        href={(page) => href(query.rating, page)}
        previousLabel="Newer"
        nextLabel="Older"
      />
    </>
  );
}

export default function FeedbackPage(props: PageProps<"/customers/feedback">) {
  return (
    <PageContainer>
      <PageHeader
        title="Customer feedback"
        description="How customers rated their visits, from the link they are sent afterwards."
        breadcrumbs={[{ label: "Customers", href: "/customers" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <FeedbackOverview {...props} />
      </Suspense>
    </PageContainer>
  );
}
