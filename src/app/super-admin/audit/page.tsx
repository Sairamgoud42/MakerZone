import type { Metadata } from "next";
import { ChevronRight, SearchX } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { isAppError } from "@/lib/errors";
import { listAuditQuerySchema, type ListAuditQuery } from "@/modules/saas";
import { listAuditLogs, type AuditEntry } from "@/modules/saas/server";

import { dateTime, humanise } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";

export const metadata: Metadata = { title: "Audit log" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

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
    <form className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4" role="search">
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
        <NativeSelect name="scope" defaultValue={query.scope ?? ""}>
          <NativeSelectOption value="">Everything</NativeSelectOption>
          <NativeSelectOption value="business">Business actions</NativeSelectOption>
          <NativeSelectOption value="platform">Platform actions</NativeSelectOption>
        </NativeSelect>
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
        <EmptyState icon={SearchX}>Nothing matches.</EmptyState>
      ) : (
        <ol className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card">
          {page.data.map((entry) => (
            <li key={entry.id}>
              <details className="group">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
                  <ChevronRight
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
                  />
                  <span className="w-40 shrink-0 text-muted-foreground tabular-nums">
                    {dateTime.format(new Date(entry.occurredAt))}
                  </span>
                  <span className="font-mono break-all">{entry.action}</span>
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
                <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 border-t bg-muted/20 px-4 py-3 text-xs">
                  <dt className="text-muted-foreground">Entity</dt>
                  <dd className="min-w-0 font-mono break-all">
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
                      <dd className="min-w-0 font-mono break-all">{entry.requestId}</dd>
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
    <PageContainer>
      <PageHeader
        title="Audit log"
        description={
          <>
            Every recorded action across MakerZone, newest first. Read-only; sensitive values were
            removed when they were recorded. Your searches are recorded too.
          </>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Trail searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}
