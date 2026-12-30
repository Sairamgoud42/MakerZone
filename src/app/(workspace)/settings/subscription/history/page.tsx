import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { getSubscriptionHistory } from "@/modules/subscriptions/server";

import { requireWorkspacePage } from "../../../_lib/require-workspace";
import { HistoryList } from "../history-list";

export const metadata: Metadata = { title: "Subscription history" };

const PATH = "/settings/subscription/history";
/** Moments per page. */
const PAGE_SIZE = 30;

/** The cursor from the previous page: a timestamp, else ignored (the newest page). */
function cursor(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value))
    ? value
    : undefined;
}

async function History({
  searchParams,
}: {
  searchParams: PageProps<"/settings/subscription/history">["searchParams"];
}) {
  const ctx = await requireWorkspacePage(PATH);
  if (!ctx.permissions.has("business_admin.subscription.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the subscription of this business.
      </p>
    );
  }
  const before = cursor((await searchParams).before);
  const history = await getSubscriptionHistory(ctx.client, ctx.tenant.id, {
    before,
    limit: PAGE_SIZE,
  });

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Every change to your plan and its status, and every payment and refund, newest first. Times
        are in your business&apos;s time zone ({history.timezone}).
      </p>
      <HistoryList moments={history.moments} timezone={history.timezone} />
      {(before || history.nextBefore) && (
        <nav aria-label="Pages" className="flex gap-2">
          {before && (
            <Button asChild variant="outline" size="sm">
              <Link href={PATH}>Newest</Link>
            </Button>
          )}
          {history.nextBefore && (
            <Button asChild variant="outline" size="sm">
              <Link href={`${PATH}?before=${encodeURIComponent(history.nextBefore)}`}>Older</Link>
            </Button>
          )}
        </nav>
      )}
    </div>
  );
}

export default function SubscriptionHistoryPage(
  props: PageProps<"/settings/subscription/history">,
) {
  return (
    <PageContainer>
      <PageHeader
        title="Subscription history"
        breadcrumbs={[{ label: "Subscription", href: "/settings/subscription" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <History searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
