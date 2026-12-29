import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { isAppError } from "@/lib/errors";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { findPatient } from "@/modules/clinic/server";
import { formatMoney } from "@/modules/core";
import { getBusinessCurrency, listFiles } from "@/modules/core/server";
import type { CustomerHistorySummary } from "@/modules/crm";
import {
  getCustomerCommunications,
  getCustomerSummary,
  getCustomerTimeline,
  listCustomerGroups,
  listCustomerNotes,
  listCustomerTags,
  listFollowUpAssignees,
  listFeedback,
  listFollowUps,
  listGroupsOfCustomer,
  listTags,
} from "@/modules/crm/server";
import { formatPhone } from "@/modules/customers";
import { getCustomer } from "@/modules/customers/server";
import { getCustomerChannels } from "@/modules/notifications/server";
import { listCustomerMemberships } from "@/modules/salon/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { CustomerForm } from "../customer-form";
import { FeedbackList } from "../feedback/feedback-list";
import { CustomerGroups } from "../groups/group-controls";
import { CustomerCommunications } from "./customer-communications";
import { CustomerDocuments } from "./customer-documents";
import { CustomerFollowUps } from "./customer-follow-ups";
import { CustomerHistory } from "./customer-history";
import { CustomerMemberships } from "./customer-memberships";
import { CustomerMessages } from "./customer-messages";
import { CustomerNotes } from "./customer-notes";
import { CustomerTags } from "./customer-tags";
import { DeleteCustomer } from "./delete-customer";

export const metadata: Metadata = { title: "Customer" };

const SOURCE_LABEL = {
  manual: "Added by your team",
  import: "Imported",
  booking: "Online booking",
  store: "Online store",
  pos: "Billing counter",
} as const;

const date = (iso: string, timeZone = "Asia/Kolkata") =>
  new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone }).format(new Date(iso));

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

/** "12 visits · last on 3 Dec 2026 · next on 14 Dec 2026 · 1 no-show · ₹18,500 spent · ₹1,500 due". */
function summaryParts(summary: CustomerHistorySummary, currency: string, timeZone: string) {
  const parts: string[] = [];
  const a = summary.appointments;
  if (a) {
    parts.push(count(a.completed, "visit", "visits"));
    if (a.lastVisitAt) parts.push(`last on ${date(a.lastVisitAt, timeZone)}`);
    if (a.nextAt) parts.push(`next on ${date(a.nextAt, timeZone)}`);
    if (a.noShows > 0) parts.push(count(a.noShows, "no-show", "no-shows"));
    if (a.cancelled > 0) parts.push(`${a.cancelled.toLocaleString("en-IN")} cancelled`);
  }
  const i = summary.invoices;
  if (i) {
    parts.push(`${formatMoney(i.total, currency)} spent`);
    if (i.due > 0) parts.push(`${formatMoney(i.due, currency)} due`);
  }
  return parts;
}

async function CustomerDetails({ params, searchParams }: PageProps<"/customers/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/customers/${id}`);
  if (!ctx.permissions.has("core.customer.view") || !z.uuid().safeParse(id).success) {
    notFound();
  }

  let customer;
  try {
    customer = await getCustomer(ctx.client, ctx.tenant.id, id);
  } catch (error) {
    if (isAppError(error) && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  const created = (await searchParams).created === "1";
  const active = ctx.tenant.status === "active";
  const canEdit = active && ctx.permissions.has("core.customer.update");
  const canDelete = active && ctx.permissions.has("core.customer.delete");
  const contact = [formatPhone(customer.phone), customer.email].filter(Boolean).join(" · ");
  const documents = await listFiles(ctx.client, ctx.tenant.id, {
    purpose: "customer_document",
    entityId: customer.id,
  });

  // Notes, tags and history: the CRM module (Task 8.1).
  const crm = ctx.enabledModules.has("crm");
  const can = (permission: string) => ctx.permissions.has(permission);
  const seesNotes = crm && can("crm.note.view");
  const clinic = ctx.enabledModules.has("clinic") && can("clinic.patient.view");
  const [
    timeZone,
    currency,
    channels,
    memberships,
    patient,
    summary,
    timeline,
    notes,
    tags,
    allTags,
  ] = await Promise.all([
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
    getCustomerChannels(ctx.client, ctx.tenant.id, customer.id),
    ctx.enabledModules.has("salon") ? listCustomerMemberships(ctx.client, customer.id) : null,
    clinic ? findPatient(ctx.client, ctx.tenant.id, customer.id) : null,
    crm ? getCustomerSummary(ctx.client, ctx.tenant.id, customer.id) : null,
    crm ? getCustomerTimeline(ctx.client, ctx.tenant.id, customer.id) : null,
    seesNotes ? listCustomerNotes(ctx.client, ctx.tenant.id, customer.id) : null,
    seesNotes ? listCustomerTags(ctx.client, ctx.tenant.id, customer.id) : null,
    seesNotes && active && can("crm.note.create") ? listTags(ctx.client, ctx.tenant.id) : [],
  ]);
  const [groups, allGroups, followUps, assignees, communications, feedback] = seesNotes
    ? await Promise.all([
        listGroupsOfCustomer(ctx.client, ctx.tenant.id, customer.id),
        listCustomerGroups(ctx.client, ctx.tenant.id),
        listFollowUps(ctx.client, ctx.tenant.id, { customerId: customer.id, pageSize: 20 }),
        listFollowUpAssignees(ctx.client, ctx.tenant.id),
        // What was sent to them and the calls logged (Task 11.6).
        getCustomerCommunications(ctx.client, ctx.tenant.id, customer.id),
        // Their latest answers after a visit (Task 11.7).
        listFeedback(ctx.client, ctx.tenant.id, { customerId: customer.id, pageSize: 5 }),
      ])
    : [[], [], null, [], null, null];
  const history = summary ? summaryParts(summary, currency, timeZone) : [];

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{customer.fullName}</h1>
        {contact && <p className="text-sm text-muted-foreground">{contact}</p>}
        <p className="text-xs text-muted-foreground">
          {SOURCE_LABEL[customer.source]} · since {date(customer.createdAt, timeZone)}
          {customer.marketingConsent && customer.consentAt && (
            <> · agreed to offers on {date(customer.consentAt, timeZone)}</>
          )}
        </p>
        {history.length > 0 && <p className="text-sm">{history.join(" · ")}</p>}
        {patient ? (
          <Link href={`/patients/${customer.id}`} className="text-sm underline underline-offset-4">
            Patient no. {patient.patientNumber}
          </Link>
        ) : (
          clinic &&
          active &&
          can("clinic.patient.create") && (
            <Link
              href={`/patients/new?customer=${customer.id}`}
              className="text-sm underline underline-offset-4"
            >
              Register as a patient
            </Link>
          )
        )}
      </div>
      {created && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          Customer added.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Messages</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <CustomerMessages
            tenantId={ctx.tenant.id}
            customerId={customer.id}
            initial={channels.map(({ channel, accepted, recordedAt }) => ({
              channel,
              accepted,
              recordedAt,
            }))}
            hasEmail={Boolean(customer.email)}
            hasPhone={Boolean(customer.phone)}
            timeZone={timeZone}
            canEdit={canEdit}
          />
        </CardContent>
      </Card>
      {memberships && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Memberships</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <CustomerMemberships
              memberships={memberships}
              currency={currency}
              timeZone={timeZone}
            />
          </CardContent>
        </Card>
      )}
      {followUps && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Follow-ups</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <CustomerFollowUps
              customerId={customer.id}
              followUps={followUps.items}
              total={followUps.total}
              assignees={assignees}
              me={ctx.membership.id}
              timeZone={timeZone}
              now={new Date().toISOString()}
              active={active}
              canAdd={active && can("crm.note.create")}
            />
          </CardContent>
        </Card>
      )}
      {(groups.length > 0 || allGroups.length > 0) && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Groups</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <CustomerGroups
              customerId={customer.id}
              groups={groups}
              all={allGroups}
              canChange={active && can("crm.note.create")}
            />
          </CardContent>
        </Card>
      )}
      {tags && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Tags</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <CustomerTags
              tenantId={ctx.tenant.id}
              customerId={customer.id}
              initial={tags}
              suggestions={allTags}
              canEdit={active && can("crm.note.create")}
            />
          </CardContent>
        </Card>
      )}
      {notes && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Notes</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <CustomerNotes
              tenantId={ctx.tenant.id}
              customerId={customer.id}
              initial={notes}
              timeZone={timeZone}
              canCreate={active && can("crm.note.create")}
              canUpdate={active && can("crm.note.update")}
              canDelete={active && can("crm.note.delete")}
            />
          </CardContent>
        </Card>
      )}
      {feedback && feedback.summary.asked + feedback.total > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Feedback</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              {feedback.summary.answered === 0
                ? `Asked ${feedback.summary.asked} ${feedback.summary.asked === 1 ? "time" : "times"}, no answer yet.`
                : `${feedback.summary.average?.toFixed(1)} out of 5 from ${feedback.summary.answered} ${feedback.summary.answered === 1 ? "answer" : "answers"}.`}
            </p>
            {feedback.items.length > 0 && (
              <FeedbackList items={feedback.items} timeZone={timeZone} showCustomer={false} />
            )}
          </CardContent>
        </Card>
      )}
      {communications && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Contact history</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <CustomerCommunications
              tenantId={ctx.tenant.id}
              customerId={customer.id}
              initial={communications}
              timeZone={timeZone}
              canLog={active && can("crm.note.create")}
              canRemoveAny={can("crm.note.delete")}
            />
          </CardContent>
        </Card>
      )}
      {timeline && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>History</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <CustomerHistory
              tenantId={ctx.tenant.id}
              customerId={customer.id}
              initial={timeline}
              currency={currency}
              timeZone={timeZone}
            />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Details</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <CustomerForm customer={customer} disabled={!canEdit} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Documents</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <CustomerDocuments
            tenantId={ctx.tenant.id}
            customerId={customer.id}
            initial={documents}
            canUpload={canEdit}
          />
        </CardContent>
      </Card>
      {canDelete && (
        <div>
          <DeleteCustomer id={customer.id} name={customer.fullName} />
        </div>
      )}
    </>
  );
}

export default function CustomerPage(props: PageProps<"/customers/[id]">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/customers" className="text-sm text-muted-foreground hover:text-foreground">
        ← Customers
      </Link>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <CustomerDetails {...props} />
      </Suspense>
    </div>
  );
}
