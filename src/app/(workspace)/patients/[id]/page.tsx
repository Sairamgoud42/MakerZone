import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{patient.fullName}</h1>
        <p className="text-sm">
          Patient no. <span className="font-mono">{patient.patientNumber}</span>
        </p>
        {about.length > 0 && <p className="text-sm text-muted-foreground">{about.join(" · ")}</p>}
        <Link href={`/customers/${id}`} className="text-sm underline underline-offset-4">
          Open their customer page to change their name, phone or date of birth
        </Link>
      </div>
      {(await searchParams).registered === "1" && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          Patient registered.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Visits</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <VisitHistory
            tenantId={ctx.tenant.id}
            patientId={id}
            initial={visits}
            currency={currency}
            timeZone={timeZone}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Registration</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <PatientForm
            target={{ kind: "patient", patient }}
            disabled={!active || !ctx.permissions.has("clinic.patient.update")}
          />
        </CardContent>
      </Card>
      {active && ctx.permissions.has("clinic.patient.delete") && (
        <div>
          <RemovePatient id={id} name={patient.fullName} />
        </div>
      )}
    </>
  );
}

export default function PatientPage(props: PageProps<"/patients/[id]">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/patients" className="text-sm text-muted-foreground hover:text-foreground">
        ← Patients
      </Link>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <PatientDetails {...props} />
      </Suspense>
    </div>
  );
}
