import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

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

function Choice({ to, current, label }: { to: string; current: boolean; label: string }) {
  return (
    <Link
      href={to}
      aria-current={current ? "page" : undefined}
      className={
        current
          ? "rounded-md bg-muted px-3 py-1.5 font-medium"
          : "rounded-md px-3 py-1.5 text-muted-foreground hover:text-foreground"
      }
    >
      {label}
    </Link>
  );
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
      <div className="flex flex-wrap gap-4 text-sm">
        <nav aria-label="Whose" className="flex gap-1">
          <Choice to={href({ ...view, who: "me", page: 1 })} current={who === "me"} label="Mine" />
          <Choice
            to={href({ ...view, who: "everyone", page: 1 })}
            current={who === "everyone"}
            label="Everyone's"
          />
        </nav>
        <nav aria-label="Which" className="flex gap-1">
          <Choice
            to={href({ ...view, state: "open", page: 1 })}
            current={query.state === "open"}
            label="To do"
          />
          <Choice
            to={href({ ...view, state: "closed", page: 1 })}
            current={query.state === "closed"}
            label="Finished"
          />
        </nav>
      </div>
      {query.state === "open" && result.overdue > 0 && (
        <p className="text-sm font-medium text-destructive">
          {result.overdue.toLocaleString("en-IN")} overdue
        </p>
      )}
      {result.items.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          {query.state === "closed"
            ? "None finished yet."
            : "Nothing to follow up. Add one from a customer's page."}
        </p>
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
      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-between text-sm">
          {view.page > 1 ? (
            <Link href={href({ ...view, page: view.page - 1 })} className="underline">
              ← Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground">
            Page {view.page} of {pages}
          </span>
          {view.page < pages ? (
            <Link href={href({ ...view, page: view.page + 1 })} className="underline">
              Next →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}

export default function FollowUpsPage(props: PageProps<"/follow-ups">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Follow-ups</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <FollowUps searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
