import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { listServiceCategories, listServices } from "@/modules/core/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { catalogAccess } from "../_lib/page-data";
import { CategoryList } from "./category-list";

export const metadata: Metadata = { title: "Service categories" };

async function Categories() {
  const ctx = await requireWorkspacePage("/services/categories");
  if (!ctx.permissions.has("core.service.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the services catalogue.
      </p>
    );
  }
  const [categories, services] = await Promise.all([
    listServiceCategories(ctx.client, ctx.tenant.id),
    listServices(ctx.client, ctx.tenant.id),
  ]);
  const access = catalogAccess(ctx);
  return (
    <CategoryList
      categories={categories.map((c) => ({
        id: c.id,
        name: c.name,
        serviceCount: services.filter((s) => s.categoryId === c.id).length,
      }))}
      canCreate={access.canCreate}
      canEdit={access.full}
      canDelete={access.canDelete}
    />
  );
}

export default function CategoriesPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Service categories"
        breadcrumbs={[{ label: "Services", href: "/services" }]}
      />
      <Suspense fallback={<CardSkeleton />}>
        <Categories />
      </Suspense>
    </PageContainer>
  );
}
