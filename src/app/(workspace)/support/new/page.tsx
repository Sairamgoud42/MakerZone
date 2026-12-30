import type { Metadata } from "next";
import { Suspense } from "react";

import { FormSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { NewTicketForm } from "./new-ticket-form";

export const metadata: Metadata = { title: "New ticket" };

async function NewTicket() {
  const ctx = await requireWorkspacePage("/support/new");
  if (!ctx.permissions.has("support.ticket.create")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You can&apos;t open support tickets. Ask the owner of the business.
      </p>
    );
  }
  return <NewTicketForm />;
}

export default function NewTicketPage() {
  return (
    <PageContainer>
      <PageHeader
        title="New ticket"
        description="Tell us what's wrong or what you need. The more detail, the faster we can help."
        breadcrumbs={[{ label: "Support", href: "/support" }]}
      />
      <Suspense fallback={<FormSkeleton fields={4} />}>
        <NewTicket />
      </Suspense>
    </PageContainer>
  );
}
