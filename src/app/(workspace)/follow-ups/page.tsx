import { AlertTriangle, ListChecks } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { FilterTabs } from "@/components/shared/filter-tabs";
import { Pagination } from "@/components/shared/pagination";
import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { listFollowUpsQuerySchema } from "@/modules/crm";
import { listFollowUpAssignees, listFollowUps } from "@/modules/crm/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { FollowUpList } from "./follow-up-list";

export const metadata: Metadata = { title: "Follow-ups" };

type View = { who: "me" | "everyone"; state: "open" | "closed"; page: number };

function href({ who, state, page }: View) {
  const params = new URLSearchParams();
  if (who === "everyone") params.set("who", who);
  if (state === "closed") params.set("state", state);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/follow-ups?${query}` : "/follow-ups";
}

/** The caller's follow-ups, or everyone's (Task 11.5). They are added from a customer's page. */
async function FollowUps({
  searchParams,
}: {
  searchParams: PageProps<"/follow-ups">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/follow-ups");
  if (!ctx.enabledModules.has("crm") || !ctx.permissions.has("crm.note.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to follow-ups.
      </p>
    );
  }
  const params = await searchParams;
  const who = params.who === "everyone" ? "everyone" : "me";
  const me = ctx.membership.id;
  const filter = { assignedTo: who === "me" ? me : undefined };
  const parsed = listFollowUpsQuerySchema.safeParse({
    ...filter,
    state: params.state,
    page: params.page,
  });
  const query = parsed.success ? parsed.data : listFollowUpsQuerySchema.parse(filter);
  await connection();
  const [result, assignees, timeZone] = await Promise.all([
    listFollowUps(ctx.client, ctx.tenant.id, query),
    listFollowUpAssignees(ctx.client, ctx.tenant.id),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const view: View = { who, state: query.state, page: query.page };
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-3">
        <FilterTabs
          label="Whose"
          items={[
            { href: href({ ...view, who: "me", page: 1 }), label: "Mine", current: who === "me" },
            {
              href: href({ ...view, who: "everyone", page: 1 }),
              label: "Everyone's",
              current: who === "everyone",
            },
          ]}
        />
        <FilterTabs
          label="Which"
          items={[
            {
              href: href({ ...view, state: "open", page: 1 }),
              label: "To do",
              current: query.state === "open",
            },
            {
              href: href({ ...view, state: "closed", page: 1 }),
              label: "Finished",
              current: query.state === "closed",
            },
          ]}
        />
      </div>
      {query.state === "open" && result.overdue > 0 && (
        <p className="flex items-center gap-1.5 text-sm font-medium text-destructive">
          <AlertTriangle aria-hidden className="size-4" />
          {result.overdue.toLocaleString("en-IN")} overdue
        </p>
      )}
      {result.items.length === 0 ? (
        <EmptyState icon={ListChecks}>
          {query.state === "closed"
            ? "None finished yet."
            : "Nothing to follow up. Add one from a customer's page."}
        </EmptyState>
      ) : (
        <FollowUpList
          followUps={result.items}
          assignees={assignees}
          me={me}
          timeZone={timeZone}
          now={new Date().toISOString()}
          active={ctx.tenant.status === "active"}
        />
      )}
      <Pagination page={view.page} pages={pages} href={(page) => href({ ...view, page })} />
    </div>
  );
}

export default function FollowUpsPage(props: PageProps<"/follow-ups">) {
  return (
    <PageContainer>
      <PageHeader title="Follow-ups" />
      <Suspense fallback={<CardSkeleton />}>
        <FollowUps searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
