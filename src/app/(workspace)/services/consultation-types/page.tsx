import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { listConsultationTypes } from "@/modules/clinic/server";
import { getBusinessCurrency, listServices } from "@/modules/core/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { catalogAccess } from "../_lib/page-data";
import { ConsultationTypeList } from "./consultation-type-list";

export const metadata: Metadata = { title: "Consultation types" };

/** Which services are consultations, and of what kind (Task 11.4). */
async function ConsultationTypes() {
  const ctx = await requireWorkspacePage("/services/consultation-types");
  if (!ctx.enabledModules.has("clinic") || !ctx.permissions.has("core.service.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to consultation types.
      </p>
    );
  }
  const [services, types, currency] = await Promise.all([
    listServices(ctx.client, ctx.tenant.id),
    listConsultationTypes(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  if (services.length === 0) {
    return (
      <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
        No services yet. Add your consultations as services first, with their duration and fee.
      </p>
    );
  }
  const kinds = new Map(types.map((t) => [t.serviceId, t.kind]));
  return (
    <ConsultationTypeList
      services={services.map((s) => ({
        id: s.id,
        name: s.name,
        durationMin: s.durationMin,
        price: s.price,
        kind: kinds.get(s.id) ?? null,
      }))}
      currency={currency}
      canManage={catalogAccess(ctx).full}
    />
  );
}

export default function ConsultationTypesPage() {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <Link href="/services" className="text-sm text-muted-foreground hover:text-foreground">
        ← Services
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Consultation types</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Choose which services are consultations. The kind shows in a patient&apos;s visits; the
          duration, fee, tax and doctors are the service&apos;s own.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <ConsultationTypes />
      </Suspense>
    </div>
  );
}
