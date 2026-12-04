import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { isAppError } from "@/lib/errors";
import { listFiles } from "@/modules/core/server";
import { formatPhone } from "@/modules/customers";
import { getCustomer } from "@/modules/customers/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { CustomerForm } from "../customer-form";
import { CustomerDocuments } from "./customer-documents";
import { DeleteCustomer } from "./delete-customer";

export const metadata: Metadata = { title: "Customer" };

const SOURCE_LABEL = {
  manual: "Added by your team",
  import: "Imported",
  booking: "Online booking",
  store: "Online store",
  pos: "Billing counter",
} as const;

const date = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(
    new Date(iso),
  );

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

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{customer.fullName}</h1>
        {contact && <p className="text-sm text-muted-foreground">{contact}</p>}
        <p className="text-xs text-muted-foreground">
          {SOURCE_LABEL[customer.source]} · since {date(customer.createdAt)}
          {customer.marketingConsent && customer.consentAt && (
            <> · agreed to offers on {date(customer.consentAt)}</>
          )}
        </p>
      </div>
      {created && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          Customer added.
        </p>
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
