import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { TicketAttachments } from "@/components/support/ticket-attachments";
import { TicketStatusBadge } from "@/components/support/ticket-status";
import { TicketThread } from "@/components/support/ticket-thread";
import { isAppError } from "@/lib/errors";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import {
  TICKET_CATEGORY_LABEL,
  TICKET_PRIORITY_LABEL,
  isDone,
  ticketNumber,
} from "@/modules/support";
import { getTicket } from "@/modules/support/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { CloseTicketButton, RatingForm, ReplyForm } from "./ticket-forms";

export const metadata: Metadata = { title: "Support ticket" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One ticket: the conversation, its files, a reply, closing and rating it (Tasks 12.1–12.2). */
async function Ticket({ params }: { params: PageProps<"/support/[id]">["params"] }) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/support/${id}`);
  if (!UUID.test(id) || !ctx.permissions.has("support.ticket.view")) notFound();
  await connection();
  const [ticket, timeZone] = await Promise.all([
    getTicket(ctx.client, ctx.tenant.id, id).catch((error: unknown) => {
      if (isAppError(error) && error.code === "NOT_FOUND") notFound();
      throw error;
    }),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const when = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone });
  const canReply = ctx.permissions.has("support.ticket.create") && ticket.status !== "closed";

  return (
    <>
      <PageHeader
        title={
          <>
            <span className="text-muted-foreground">{ticketNumber(ticket.number)}</span>{" "}
            {ticket.subject}
          </>
        }
        description={[
          TICKET_CATEGORY_LABEL[ticket.category],
          `${TICKET_PRIORITY_LABEL[ticket.priority]} priority`,
          `Opened ${ticket.createdBy ? `by ${ticket.createdBy} ` : ""}on ${when.format(new Date(ticket.createdAt))}`,
        ].join(" · ")}
        breadcrumbs={[{ label: "Support", href: "/support" }]}
        actions={
          <>
            <TicketStatusBadge status={ticket.status} side="member" />
            {ticket.status !== "closed" && <CloseTicketButton ticketId={ticket.id} />}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        <TicketThread
          messages={ticket.messages}
          events={ticket.events}
          side="member"
          timeZone={timeZone}
        />
        {(canReply || ticket.attachments.length > 0) && (
          <SectionCard
            title="Files"
            description={canReply ? "Screenshots or documents that show the problem." : undefined}
          >
            <TicketAttachments
              attachments={ticket.attachments}
              side="member"
              timeZone={timeZone}
              apiBase={`/api/v1/support/tickets/${ticket.id}`}
              tenantId={ctx.tenant.id}
              canAdd={canReply}
            />
          </SectionCard>
        )}
        {canReply && (
          <SectionCard title="Reply">
            <ReplyForm ticketId={ticket.id} reopens={ticket.status === "resolved"} />
          </SectionCard>
        )}
        {ticket.status === "closed" && (
          <p className="text-sm text-muted-foreground">
            This ticket is closed.
            {ctx.permissions.has("support.ticket.create") && (
              <>
                {" "}
                If you need more help,{" "}
                <Link href="/support/new" className="underline">
                  open a new one
                </Link>
                .
              </>
            )}
          </p>
        )}
        {isDone(ticket.status) && (
          <SectionCard
            title="Rate the help"
            description="Tell us how it went. Only MakerZone sees this."
          >
            <RatingForm
              ticketId={ticket.id}
              rating={ticket.rating}
              comment={ticket.ratingComment}
            />
          </SectionCard>
        )}
      </div>
    </>
  );
}

export default function TicketPage(props: PageProps<"/support/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <Ticket params={props.params} />
      </Suspense>
    </PageContainer>
  );
}
