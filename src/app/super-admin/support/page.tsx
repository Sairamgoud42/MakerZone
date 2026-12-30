import { AlarmClock, Inbox, LifeBuoy, SearchX, UserX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { FilterTabs } from "@/components/shared/filter-tabs";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { StatCard } from "@/components/shared/stat-card";
import { OverdueBadge, TicketStatusBadge } from "@/components/support/ticket-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  TICKET_PRIORITY_LABEL,
  adminListTicketsQuerySchema,
  isDone,
  ticketNumber,
  type AdminListTicketsQuery,
} from "@/modules/support";
import { adminListTickets } from "@/modules/support/server";

import { indiaDateTime } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";

export const metadata: Metadata = { title: "Support tickets" };

type Filters = {
  state: AdminListTicketsQuery["state"];
  assigned?: AdminListTicketsQuery["assigned"];
  tenantId?: string;
  q?: string;
  page?: number;
};

/** A link to this list with some filters changed. */
function href({ state, assigned, tenantId, q, page }: Filters) {
  const params = new URLSearchParams();
  if (state !== "active") params.set("state", state);
  if (assigned) params.set("assigned", assigned);
  if (tenantId) params.set("tenantId", tenantId);
  if (q) params.set("q", q);
  if (page && page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/support?${query}` : "/support";
}

const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);

/** Every business's tickets: what needs a reply first (Task 12.1). */
async function Tickets({
  searchParams,
}: {
  searchParams: PageProps<"/super-admin/support">["searchParams"];
}) {
  const ctx = await requireAdminPage();
  const raw = await searchParams;
  const parsed = adminListTicketsQuerySchema.safeParse({
    state: one(raw.state),
    assigned: one(raw.assigned),
    tenantId: one(raw.tenantId),
    q: one(raw.q),
    page: one(raw.page),
  });
  const query = parsed.success ? parsed.data : adminListTicketsQuerySchema.parse({});
  const result = await adminListTickets(ctx.client, query);
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const filters: Filters = {
    state: query.state,
    assigned: query.assigned,
    tenantId: query.tenantId,
    q: query.q,
  };
  const number = new Intl.NumberFormat("en-IN");

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Open"
          icon={Inbox}
          value={number.format(result.counts.active)}
          note="Not resolved or closed"
        />
        <StatCard
          label="Overdue"
          icon={AlarmClock}
          value={number.format(result.counts.overdue)}
          status={result.counts.overdue > 0 ? "warning" : "good"}
          note={result.counts.overdue > 0 ? "No first reply in time" : "Every first reply on time"}
        />
        <StatCard
          label="Unassigned"
          icon={UserX}
          value={number.format(result.counts.unassigned)}
          note="Open, with nobody on it"
        />
      </div>

      <div className="flex flex-wrap gap-3">
        <FilterTabs
          label="Which tickets"
          items={(
            [
              ["active", "Open"],
              ["done", "Resolved and closed"],
              ["all", "All"],
            ] as const
          ).map(([state, label]) => ({
            href: href({ ...filters, state }),
            label,
            current: query.state === state,
          }))}
        />
        <FilterTabs
          label="Whose"
          items={(
            [
              [undefined, "Anyone's"],
              ["me", "Mine"],
              ["none", "Unassigned"],
            ] as const
          ).map(([assigned, label]) => ({
            href: href({ ...filters, assigned }),
            label,
            current: query.assigned === assigned,
          }))}
        />
      </div>

      {/* Plain GET form: filters live in the URL, so they can be shared and bookmarked. */}
      <form className="flex flex-wrap items-end gap-3" role="search">
        {query.state !== "active" && <input type="hidden" name="state" value={query.state} />}
        {query.assigned && <input type="hidden" name="assigned" value={query.assigned} />}
        {query.tenantId && <input type="hidden" name="tenantId" value={query.tenantId} />}
        <label className="flex min-w-64 flex-1 flex-col gap-1.5 text-sm">
          Search
          <Input name="q" defaultValue={query.q ?? ""} placeholder="Subject, business or #1042" />
        </label>
        <Button type="submit">Search</Button>
        {(query.q || query.tenantId) && (
          <Button asChild variant="ghost">
            <Link href={href({ state: query.state, assigned: query.assigned })}>Clear</Link>
          </Button>
        )}
      </form>

      {result.items.length === 0 ? (
        <EmptyState icon={query.q || query.tenantId ? SearchX : LifeBuoy}>
          {query.q || query.tenantId
            ? "No tickets match."
            : query.state === "active"
              ? "No open tickets. Nothing needs a reply."
              : "No tickets yet."}
        </EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              {["Ticket", "Business", "Status", "Priority", "Reply due", "Assigned to"].map((h) => (
                <TableHead key={h} scope="col">
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((t) => (
              <TableRow key={t.id}>
                <TableCell>
                  <Link href={`/support/${t.id}`} className="font-medium hover:underline">
                    <span className="text-muted-foreground">{ticketNumber(t.number)}</span>{" "}
                    {t.subject}
                  </Link>
                  <div className="text-xs text-muted-foreground">
                    {t.createdBy ?? "Someone who left"}
                  </div>
                </TableCell>
                <TableCell>
                  <Link
                    href={href({ ...filters, tenantId: t.tenantId })}
                    className="hover:underline"
                  >
                    {t.businessName}
                  </Link>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <TicketStatusBadge status={t.status} side="support" />
                    {t.overdue && <OverdueBadge />}
                  </div>
                </TableCell>
                <TableCell>{TICKET_PRIORITY_LABEL[t.priority]}</TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                  {t.firstResponseAt
                    ? "Answered"
                    : isDone(t.status)
                      ? "—"
                      : indiaDateTime.format(new Date(t.slaDueAt))}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {t.assignedToName ?? "Nobody"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Pagination page={query.page} pages={pages} href={(page) => href({ ...filters, page })} />
    </>
  );
}

export default function SupportTicketsPage({ searchParams }: PageProps<"/super-admin/support">) {
  return (
    <PageContainer>
      <PageHeader
        title="Support tickets"
        description="Every business's tickets. Unanswered ones past their reply time come first. Times are India time."
      />
      <Suspense fallback={<TableSkeleton />}>
        <Tickets searchParams={searchParams} />
      </Suspense>
    </PageContainer>
  );
}
