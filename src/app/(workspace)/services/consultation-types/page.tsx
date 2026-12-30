import type { Metadata } from "next";
import { Suspense } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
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
      <EmptyState>
        No services yet. Add your consultations as services first, with their duration and fee.
      </EmptyState>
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
    <PageContainer>
      <PageHeader
        title="Consultation types"
        description={
          <>
            Choose which services are consultations. The kind shows in a patient&apos;s visits; the
            duration, fee, tax and doctors are the service&apos;s own.
          </>
        }
        breadcrumbs={[{ label: "Services", href: "/services" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <ConsultationTypes />
      </Suspense>
    </PageContainer>
  );
}
