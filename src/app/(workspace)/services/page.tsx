import { Plus, Scissors } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { SearchInput } from "@/components/shared/search-input";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState } from "@/components/shared/empty-state";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { formatDuration, formatMoney, listServicesQuerySchema } from "@/modules/core";
import {
  getBusinessCurrency,
  listServiceCategories,
  listServices,
  type Service,
} from "@/modules/core/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { catalogAccess } from "./_lib/page-data";

export const metadata: Metadata = { title: "Services" };

function ServiceRow({ service, currency }: { service: Service; currency: string }) {
  const varies = service.branches.length > 0;
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 basis-28 flex-col">
        <Link href={`/services/${service.id}`} className="font-medium hover:underline">
          {service.name}
        </Link>
        {service.description && (
          <span className="truncate text-sm text-muted-foreground">{service.description}</span>
        )}
      </div>
      <span className="text-sm text-muted-foreground">{formatDuration(service.durationMin)}</span>
      <span className="w-24 text-right text-sm font-medium tabular-nums">
        {formatMoney(service.price, currency)}
        {varies && <span className="block text-xs font-normal text-muted-foreground">varies</span>}
      </span>
      {!service.isOnlineBookable && <StatusBadge tone="neutral">Counter only</StatusBadge>}
    </li>
  );
}

/** The rest of the catalogue, import and export, and adding a service. */
async function ServiceActions() {
  const ctx = await requireWorkspacePage("/services");
  if (!ctx.permissions.has("core.service.view")) return null;
  const links = [{ href: "/services/categories", label: "Categories" }];
  if (ctx.enabledModules.has("salon")) {
    links.push(
      { href: "/services/packages", label: "Packages" },
      { href: "/services/memberships", label: "Memberships" },
    );
  }
  if (ctx.enabledModules.has("clinic")) {
    links.push({ href: "/services/consultation-types", label: "Consultation types" });
  }
  if (
    ctx.permissions.has("core.import_export.view") ||
    ctx.permissions.has("core.import_export.export")
  ) {
    links.push({ href: "/import-export?entity=services", label: "Import / export" });
  }
  return (
    <>
      {links.map((link) => (
        <Button key={link.href} asChild size="sm" variant="outline">
          <Link href={link.href}>{link.label}</Link>
        </Button>
      ))}
      {catalogAccess(ctx).canCreate && (
        <Button asChild size="sm">
          <Link href="/services/new">
            <Plus aria-hidden />
            Add service
          </Link>
        </Button>
      )}
    </>
  );
}

async function Services({
  searchParams,
}: {
  searchParams: PageProps<"/services">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/services");
  if (!ctx.permissions.has("core.service.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the services catalogue.
      </p>
    );
  }
  const params = await searchParams;
  const parsed = listServicesQuerySchema.safeParse({
    q: typeof params.q === "string" ? params.q : undefined,
  });
  const query = parsed.success ? parsed.data : {};
  const [services, categories, currency] = await Promise.all([
    listServices(ctx.client, ctx.tenant.id, query),
    listServiceCategories(ctx.client, ctx.tenant.id),
    getBusinessCurrency(ctx.client, ctx.tenant.id),
  ]);
  const access = catalogAccess(ctx);

  const groups = [
    ...categories.map((c) => ({
      key: c.id,
      title: c.name,
      services: services.filter((s) => s.categoryId === c.id),
    })),
    { key: "none", title: "Other services", services: services.filter((s) => !s.categoryId) },
  ].filter((g) => g.services.length > 0);

  return (
    <div className="flex flex-col gap-4">
      {params.deleted === "1" && (
        <p role="status" className="rounded-xl border bg-card p-3 text-sm">
          Service removed from the catalogue.
        </p>
      )}
      <form action="/services" role="search" className="flex w-full max-w-sm gap-2">
        <SearchInput
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="Find a service"
          aria-label="Find a service"
        />
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      {groups.length === 0 ? (
        <EmptyState icon={Scissors}>
          {query.q
            ? "No service matches."
            : access.canCreate
              ? "No services yet. Add what you offer, with its duration and price."
              : "No services in the catalogue yet."}
        </EmptyState>
      ) : (
        groups.map((group) => (
          <section key={group.key} className="flex flex-col gap-2">
            <h2 className="text-sm font-medium text-muted-foreground">{group.title}</h2>
            <ul className="flex flex-col divide-y rounded-xl border bg-card">
              {group.services.map((s) => (
                <ServiceRow key={s.id} service={s} currency={currency} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

export default function ServicesPage(props: PageProps<"/services">) {
  return (
    <PageContainer>
      <PageHeader
        title="Services"
        actions={
          <Suspense>
            <ServiceActions />
          </Suspense>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Services searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
