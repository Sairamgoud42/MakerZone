import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isAppError } from "@/lib/errors";
import { listAuditQuerySchema, type ListAuditQuery } from "@/modules/saas";
import { listAuditLogs, type AuditEntry } from "@/modules/saas/server";

import { dateTime, humanise } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";

export const metadata: Metadata = { title: "Audit log" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const selectClass =
  "h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

const FILTERS = ["business", "actor", "action", "from", "to", "scope", "views"] as const;

/** This page with the same filters and another cursor. */
function pageHref(query: ListAuditQuery, cursor?: string) {
  const params = new URLSearchParams();
  for (const key of FILTERS) {
    const value = query[key];
    if (value === undefined || value === false || value === "") continue;
    params.set(key, String(value));
  }
  if (cursor) params.set("cursor", cursor);
  const text = params.toString();
  return text ? `/audit?${text}` : "/audit";
}

function actor(entry: AuditEntry) {
  if (entry.actorType === "system") return "System";
  const who = entry.actorEmail ?? "Deleted user";
  return entry.actorType === "platform_admin" ? `${who} (platform admin)` : who;
}

function Filters({ query }: { query: ListAuditQuery }) {
  return (
    <form className="flex flex-wrap items-end gap-2" role="search">
      <label className="flex flex-col gap-1.5 text-sm">
        Business address
        <Input name="business" defaultValue={query.business ?? ""} className="w-40" />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        Who (email)
        <Input name="actor" defaultValue={query.actor ?? ""} className="w-48" />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        Action
        <Input
          name="action"
          defaultValue={query.action ?? ""}
          placeholder="tenant. or tenant.suspended"
          className="w-52"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        From
        <Input type="date" name="from" defaultValue={query.from ?? ""} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        To
        <Input type="date" name="to" defaultValue={query.to ?? ""} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        Scope
        <select name="scope" defaultValue={query.scope ?? ""} className={selectClass}>
          <option value="">Everything</option>
          <option value="business">Business actions</option>
          <option value="platform">Platform actions</option>
        </select>
      </label>
      <label className="flex items-center gap-2 pb-2 text-sm">
        <input type="checkbox" name="views" value="true" defaultChecked={query.views} />
        Include views
      </label>
      <Button type="submit">Search</Button>
      <Button asChild variant="ghost">
        <Link href="/audit">Clear</Link>
      </Button>
    </form>
  );
}

async function Trail({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireAdminPage();
  const raw = await searchParams;
  const parsed = listAuditQuerySchema.safeParse(
    Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "string")),
  );
  const query = parsed.success ? parsed.data : listAuditQuerySchema.parse({});

  let page;
  let problem: string | null = parsed.success
    ? null
    : "Some filters were not valid and were ignored.";
  try {
    page = await listAuditLogs(ctx.client, query);
  } catch (error) {
    if (!isAppError(error) || error.isServerError) throw error;
    problem = error.message;
    page = { data: [], nextCursor: null };
  }

  return (
    <>
      <Filters query={query} />
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      {page.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing matches.</p>
      ) : (
        <ol className="flex flex-col divide-y rounded-lg border">
          {page.data.map((entry) => (
            <li key={entry.id}>
              <details className="group px-4 py-2">
                <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm">
                  <span className="w-40 shrink-0 text-muted-foreground tabular-nums">
                    {dateTime.format(new Date(entry.occurredAt))}
                  </span>
                  <span className="font-mono">{entry.action}</span>
                  <span className="text-muted-foreground">{actor(entry)}</span>
                  {entry.tenant && (
                    <Link
                      href={`/tenants/${entry.tenant.id}`}
                      className="text-muted-foreground underline-offset-4 hover:underline"
                    >
                      {entry.tenant.name ?? entry.tenant.slug}
                    </Link>
                  )}
                </summary>
                <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-xs">
                  <dt className="text-muted-foreground">Entity</dt>
                  <dd className="font-mono">
                    {humanise(entry.entityType)}
                    {entry.entityId ? ` · ${entry.entityId}` : ""}
                  </dd>
                  {entry.ip && (
                    <>
                      <dt className="text-muted-foreground">From</dt>
                      <dd>
                        {entry.ip}
                        {entry.userAgent ? ` · ${entry.userAgent}` : ""}
                      </dd>
                    </>
                  )}
                  {entry.requestId && (
                    <>
                      <dt className="text-muted-foreground">Request</dt>
                      <dd className="font-mono">{entry.requestId}</dd>
                    </>
                  )}
                  <dt className="text-muted-foreground">Changes</dt>
                  <dd>
                    {Object.keys(entry.changes).length === 0 ? (
                      "—"
                    ) : (
                      <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono whitespace-pre-wrap">
                        {JSON.stringify(entry.changes, null, 2)}
                      </pre>
                    )}
                  </dd>
                </dl>
              </details>
            </li>
          ))}
        </ol>
      )}
      <nav aria-label="Pages" className="flex gap-2">
        {query.cursor && (
          <Button asChild variant="outline" size="sm">
            <Link href={pageHref(query)}>Newest</Link>
          </Button>
        )}
        {page.nextCursor && (
          <Button asChild variant="outline" size="sm">
            <Link href={pageHref(query, page.nextCursor)}>Older</Link>
          </Button>
        )}
      </nav>
    </>
  );
}

export default function AuditPage({ searchParams }: PageProps<"/super-admin/audit">) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-10">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Audit log</h1>
        <p className="text-sm text-muted-foreground">
          Every recorded action across MakerZone, newest first. Read-only; sensitive values were
          removed when they were recorded. Your searches are recorded too.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Trail searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
