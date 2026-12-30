import { LifeBuoy, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { FilterTabs } from "@/components/shared/filter-tabs";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/shared/pagination";
import { TicketStatusBadge } from "@/components/support/ticket-status";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { TICKET_CATEGORY_LABEL, listTicketsQuerySchema, ticketNumber } from "@/modules/support";
import { listTickets } from "@/modules/support/server";

import { requireWorkspacePage } from "../_lib/require-workspace";

export const metadata: Metadata = { title: "Support" };

type State = "active" | "done";

function href(state: State, page: number) {
  const params = new URLSearchParams();
  if (state === "done") params.set("state", state);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/support?${query}` : "/support";
}

async function NewTicketButton() {
  const ctx = await requireWorkspacePage("/support");
  if (!ctx.permissions.has("support.ticket.create")) return null;
  return (
    <Button asChild>
      <Link href="/support/new">
        <Plus aria-hidden />
        New ticket
      </Link>
    </Button>
  );
}

/** The caller's tickets, or all the business's with support.ticket.update (Task 12.1). */
async function Tickets({ searchParams }: { searchParams: PageProps<"/support">["searchParams"] }) {
  const ctx = await requireWorkspacePage("/support");
  if (!ctx.permissions.has("support.ticket.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to support tickets. Ask the owner of the business.
      </p>
    );
  }
  const params = await searchParams;
  const state: State = params.state === "done" ? "done" : "active";
  const parsed = listTicketsQuerySchema.safeParse({ state, page: params.page });
  const query = parsed.success ? parsed.data : listTicketsQuerySchema.parse({ state });
  await connection();
  const [result, timeZone] = await Promise.all([
    listTickets(ctx.client, ctx.tenant.id, query),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const everyone = ctx.permissions.has("support.ticket.update");
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const when = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });

  return (
    <div className="flex flex-col gap-4">
      <FilterTabs
        label="Which tickets"
        items={[
          { href: href("active", 1), label: "Open", current: state === "active" },
          { href: href("done", 1), label: "Resolved and closed", current: state === "done" },
        ]}
      />
      {result.items.length === 0 ? (
        <EmptyState icon={LifeBuoy}>
          {state === "done"
            ? "No resolved or closed tickets yet."
            : "No open tickets. If something isn't working, or you have a question about your plan, open a ticket and MakerZone support will reply."}
        </EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Ticket</TableHead>
              <TableHead scope="col">Status</TableHead>
              <TableHead scope="col" className="hidden md:table-cell">
                About
              </TableHead>
              {everyone && (
                <TableHead scope="col" className="hidden lg:table-cell">
                  Opened by
                </TableHead>
              )}
              <TableHead scope="col" className="hidden sm:table-cell">
                Last activity
              </TableHead>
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
                </TableCell>
                <TableCell>
                  <TicketStatusBadge status={t.status} side="member" />
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  {TICKET_CATEGORY_LABEL[t.category]}
                </TableCell>
                {everyone && (
                  <TableCell className="hidden lg:table-cell">{t.createdBy ?? "—"}</TableCell>
                )}
                <TableCell className="hidden whitespace-nowrap sm:table-cell">
                  <time dateTime={t.lastActivityAt}>{when.format(new Date(t.lastActivityAt))}</time>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pagination page={query.page} pages={pages} href={(page) => href(state, page)} />
    </div>
  );
}

export default function SupportPage(props: PageProps<"/support">) {
  return (
    <PageContainer>
      <PageHeader
        help="support"
        title="Support"
        description="Ask MakerZone for help. We reply here and by email."
        actions={
          <Suspense>
            <NewTicketButton />
          </Suspense>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <Tickets searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
