import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { UpgradeYourPlan } from "@/components/shared/upgrade-link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { isAppError } from "@/lib/errors";
import { findPatient } from "@/modules/clinic/server";
import { formatPhone, listCustomersQuerySchema } from "@/modules/customers";
import { getCustomer, searchCustomers } from "@/modules/customers/server";
import { limitFor } from "@/modules/tenants";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { PatientForm } from "../patient-form";

export const metadata: Metadata = { title: "Register a patient" };

/** ?customer= registers a customer; ?q= looks for one; else someone new. */
async function Register({ searchParams }: PageProps<"/patients/new">) {
  const ctx = await requireWorkspacePage("/patients/new");
  if (
    ctx.tenant.status !== "active" ||
    !ctx.enabledModules.has("clinic") ||
    !ctx.permissions.has("clinic.patient.create")
  ) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You can&apos;t register patients in this business.
      </p>
    );
  }
  const params = await searchParams;
  if (typeof params.customer === "string") {
    if (!z.uuid().safeParse(params.customer).success) notFound();
    if (await findPatient(ctx.client, ctx.tenant.id, params.customer)) {
      redirect(`/patients/${params.customer}`);
    }
    let customer;
    try {
      customer = await getCustomer(ctx.client, ctx.tenant.id, params.customer);
    } catch (error) {
      if (isAppError(error) && error.code === "NOT_FOUND") notFound();
      throw error;
    }
    return (
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          <p className="text-sm">
            Registering <span className="font-medium">{customer.fullName}</span>
            {customer.phone && <>, {formatPhone(customer.phone)}</>}.
          </p>
          <PatientForm target={{ kind: "customer", id: customer.id }} />
        </CardContent>
      </Card>
    );
  }

  const parsed = listCustomersQuerySchema.safeParse({ q: params.q, pageSize: 8 });
  const q = parsed.success ? parsed.data.q : undefined;
  const found =
    q && parsed.data ? await searchCustomers(ctx.client, ctx.tenant.id, parsed.data) : null;
  const { hard } = limitFor(ctx, "customers");
  const full = hard !== null && (ctx.usage.customers ?? 0) >= hard;

  return (
    <>
      <section className="flex flex-col gap-3" aria-label="Already a customer">
        <h2 className="font-medium">Already a customer?</h2>
        <form action="/patients/new" role="search" className="flex w-full max-w-md gap-2">
          <Input
            name="q"
            type="search"
            defaultValue={q ?? ""}
            placeholder="Name, phone or email"
            aria-label="Find a customer"
          />
          <Button type="submit" variant="outline">
            Find
          </Button>
        </form>
        {found &&
          (found.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No customer matches.</p>
          ) : (
            <ul className="divide-y rounded-xl border bg-card" aria-label="Customers found">
              {found.items.map((c) => (
                <li
                  key={c.id}
                  className="flex items-center justify-between gap-3 px-4 py-2 text-sm"
                >
                  <span>
                    <span className="font-medium">{c.fullName}</span>{" "}
                    <span className="text-muted-foreground">{formatPhone(c.phone)}</span>
                  </span>
                  <Link href={`/patients/new?customer=${c.id}`} className="underline">
                    Choose<span className="sr-only"> {c.fullName}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ))}
      </section>
      <section className="flex flex-col gap-3" aria-label="Someone new">
        <h2 className="font-medium">Someone new</h2>
        {!ctx.permissions.has("core.customer.create") ? (
          <p className="text-sm text-muted-foreground">You can&apos;t add customers.</p>
        ) : full ? (
          <p className="text-sm text-muted-foreground">
            Your plan allows {hard.toLocaleString("en-IN")} customers.{" "}
            <UpgradeYourPlan canSeePlan={ctx.permissions.has("business_admin.subscription.view")} />{" "}
            to add more.
          </p>
        ) : (
          <Card>
            <CardContent className="pt-6">
              <PatientForm target={{ kind: "new" }} />
            </CardContent>
          </Card>
        )}
      </section>
    </>
  );
}

export default function NewPatientPage(props: PageProps<"/patients/new">) {
  return (
    <PageContainer>
      <PageHeader
        title="Register a patient"
        breadcrumbs={[{ label: "Patients", href: "/patients" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <Register {...props} />
      </Suspense>
    </PageContainer>
  );
}
