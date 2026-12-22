import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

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
        <nav aria-label="Pages" className="flex gap-4 text-sm font-medium">
          {before && (
            <Link href={PATH} className="underline-offset-4 hover:underline">
              Newest
            </Link>
          )}
          {history.nextBefore && (
            <Link
              href={`${PATH}?before=${encodeURIComponent(history.nextBefore)}`}
              className="underline-offset-4 hover:underline"
            >
              Older
            </Link>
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
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link
        href="/settings/subscription"
        className="text-sm text-muted-foreground hover:text-foreground"
      >
        ← Subscription
      </Link>
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Subscription history</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <History searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
