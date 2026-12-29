import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { describeAge } from "@/modules/clinic";
import { findPatient, getPatientVisits } from "@/modules/clinic/server";
import { getBusinessCurrency } from "@/modules/core/server";
import { GENDER_LABELS, formatPhone } from "@/modules/customers";
import { todayIn } from "@/modules/reporting";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { PatientForm } from "../patient-form";
import { RemovePatient } from "./remove-patient";
import { VisitHistory } from "./visit-history";

export const metadata: Metadata = { title: "Patient" };

async function PatientDetails({ params, searchParams }: PageProps<"/patients/[id]">) {
  const { id } = await params;
  const ctx = await requireWorkspacePage(`/patients/${id}`);
  if (
    !ctx.enabledModules.has("clinic") ||
    !ctx.permissions.has("clinic.patient.view") ||
    !z.uuid().safeParse(id).success
  ) {
    notFound();
  }
  const patient = await findPatient(ctx.client, ctx.tenant.id, id);
  if (!patient) notFound();
  const [visits, currency, timeZone] = await Promise.all([
    getPatientVisits(ctx.client, ctx.tenant.id, id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const active = ctx.tenant.status === "active";
  const about = [
    describeAge(patient.dob, todayIn(timeZone)),
    patient.gender && GENDER_LABELS[patient.gender],
    formatPhone(patient.phone),
    patient.email,
  ].filter(Boolean);

  return (
    <>
      <PageHeader
        title={patient.fullName}
        breadcrumbs={[{ label: "Patients", href: "/patients" }]}
        description={
          <>
            <span className="block text-foreground">
              Patient no. <span className="font-mono">{patient.patientNumber}</span>
            </span>
            {about.length > 0 && <span className="block">{about.join(" · ")}</span>}
            <Link href={`/customers/${id}`} className="underline underline-offset-4">
              Open their customer page to change their name, phone or date of birth
            </Link>
          </>
        }
        actions={
          active &&
          ctx.permissions.has("clinic.patient.delete") && (
            <RemovePatient id={id} name={patient.fullName} />
          )
        }
      />
      {(await searchParams).registered === "1" && (
        <p role="status" className="text-sm text-success">
          Patient registered.
        </p>
      )}
      <SectionCard title="Visits">
        <VisitHistory
          tenantId={ctx.tenant.id}
          patientId={id}
          initial={visits}
          currency={currency}
          timeZone={timeZone}
        />
      </SectionCard>
      <SectionCard title="Registration">
        <PatientForm
          target={{ kind: "patient", patient }}
          disabled={!active || !ctx.permissions.has("clinic.patient.update")}
        />
      </SectionCard>
    </>
  );
}

export default function PatientPage(props: PageProps<"/patients/[id]">) {
  return (
    <PageContainer>
      <Suspense fallback={<CardSkeleton />}>
        <PatientDetails {...props} />
      </Suspense>
    </PageContainer>
  );
}
