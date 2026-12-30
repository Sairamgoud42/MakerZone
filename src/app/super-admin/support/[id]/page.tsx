import { Star } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { TicketAttachments } from "@/components/support/ticket-attachments";
import { OverdueBadge, TicketStatusBadge } from "@/components/support/ticket-status";
import { TicketThread } from "@/components/support/ticket-thread";
import { isAppError } from "@/lib/errors";
import { TICKET_CATEGORY_LABEL, TICKET_PRIORITY_LABEL, ticketNumber } from "@/modules/support";
import { adminGetTicket, listSupportAgents } from "@/modules/support/server";

import { indiaDateTime } from "../../_lib/format";
import { requireAdminPage } from "../../_lib/require-admin";
import { AdminReplyForm, TicketControls } from "./ticket-admin-forms";

export const metadata: Metadata = { title: "Support ticket" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One ticket, with internal notes, files, replies and its settings (Tasks 12.1–12.2). */
async function Ticket({ params }: { params: PageProps<"/super-admin/support/[id]">["params"] }) {
  const ctx = await requireAdminPage();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [ticket, agents] = await Promise.all([
    adminGetTicket(ctx.client, id).catch((error: unknown) => {
      if (isAppError(error) && error.code === "NOT_FOUND") notFound();
      throw error;
    }),
    listSupportAgents(ctx.client),
  ]);

  return (
    <>
      <PageHeader
        title={
          <>
            <span className="text-muted-foreground">{ticketNumber(ticket.number)}</span>{" "}
            {ticket.subject}
          </>
        }
        description={
          <>
            <Link href={`/tenants/${ticket.tenantId}`} className="underline">
              {ticket.businessName}
            </Link>
            {" · "}
            {TICKET_CATEGORY_LABEL[ticket.category]}
            {" · opened by "}
            {ticket.createdBy ?? "someone who left"} on{" "}
            {indiaDateTime.format(new Date(ticket.createdAt))}
          </>
        }
        breadcrumbs={[{ label: "Support tickets", href: "/support" }]}
        actions={
          <>
            <TicketStatusBadge status={ticket.status} side="support" />
            {ticket.overdue && <OverdueBadge />}
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-4">
          <TicketThread
            messages={ticket.messages}
            events={ticket.events}
            side="support"
            timeZone="Asia/Kolkata"
          />
          <SectionCard title="Files">
            <TicketAttachments
              attachments={ticket.attachments}
              side="support"
              timeZone="Asia/Kolkata"
              apiBase={`/api/v1/admin/support/tickets/${ticket.id}`}
              canAdd={ticket.status !== "closed"}
            />
          </SectionCard>
          {ticket.status === "closed" ? (
            <p className="text-sm text-muted-foreground">
              Closed: it takes no more replies. Change the status to reopen it.
            </p>
          ) : (
            <SectionCard title="Answer">
              <AdminReplyForm ticketId={ticket.id} />
            </SectionCard>
          )}
        </div>
        <div className="flex flex-col gap-4">
          <SectionCard title="Ticket">
            <TicketControls
              key={`${ticket.status}-${ticket.priority}-${ticket.assignedTo}`}
              ticketId={ticket.id}
              status={ticket.status}
              priority={ticket.priority}
              assignedTo={ticket.assignedTo}
              agents={agents}
              me={ctx.userId}
            />
          </SectionCard>
          <SectionCard title="Reply time" className="flex flex-col gap-1 text-sm">
            <p>
              {TICKET_PRIORITY_LABEL[ticket.priority]} priority: first reply due{" "}
              {indiaDateTime.format(new Date(ticket.slaDueAt))}.
            </p>
            <p className="text-muted-foreground">
              {ticket.firstResponseAt
                ? `Answered ${indiaDateTime.format(new Date(ticket.firstResponseAt))}.`
                : ticket.overdue
                  ? "Not answered yet, and overdue."
                  : "Not answered yet. Changing the priority moves the due time until the first reply."}
            </p>
          </SectionCard>
          {ticket.rating !== null && (
            <SectionCard title="Rating" className="flex flex-col gap-1 text-sm">
              <p className="flex items-center gap-1 font-medium">
                <Star aria-hidden className="size-4 fill-warning text-warning" />
                {ticket.rating} of 5
              </p>
              {ticket.ratingComment && (
                <p className="whitespace-pre-wrap text-muted-foreground">{ticket.ratingComment}</p>
              )}
            </SectionCard>
          )}
        </div>
      </div>
    </>
  );
}

export default function SupportTicketPage(props: PageProps<"/super-admin/support/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <Ticket params={props.params} />
      </Suspense>
    </PageContainer>
  );
}
