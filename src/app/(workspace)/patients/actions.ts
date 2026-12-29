"use server";

// Patients from the workspace (Task 11.4). Same guards and services as
// /api/v1/patients; the database functions check permission and the Clinic
// module again, and audit.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { registerPatientSchema, updatePatientSchema } from "@/modules/clinic";
import { deletePatient, registerPatient, updatePatient } from "@/modules/clinic/server";
import { getActionContext, requireAccess } from "@/modules/tenants/server";

const patientId = z.uuid();

export async function registerPatientAction(values: unknown): Promise<ActionResult> {
  const result = await runAction("patients.register", async () => {
    const ctx = await getActionContext();
    const input = registerPatientSchema.parse(values);
    requireAccess(ctx, { module: "clinic", permission: "clinic.patient.create" });
    if (input.customer) {
      requireAccess(ctx, {
        module: "core",
        permission: "core.customer.create",
        quota: { metric: "customers" },
      });
    }
    return registerPatient(ctx.client, ctx.tenant.id, input);
  });
  if (!result.ok) return result;
  refresh();
  redirect(`/patients/${result.data}?registered=1`);
}

export async function updatePatientAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("patients.update", async () => {
    const ctx = await getActionContext();
    const input = updatePatientSchema.parse(values);
    requireAccess(ctx, { module: "clinic", permission: "clinic.patient.update" });
    await updatePatient(ctx.client, ctx.tenant.id, patientId.parse(id), input);
    refresh();
    return undefined;
  });
}

export async function deletePatientAction(id: string): Promise<ActionResult> {
  const result = await runAction("patients.delete", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, { module: "clinic", permission: "clinic.patient.delete" });
    await deletePatient(ctx.client, ctx.tenant.id, patientId.parse(id));
    return undefined;
  });
  if (!result.ok) return result;
  refresh();
  redirect("/patients?removed=1");
}
