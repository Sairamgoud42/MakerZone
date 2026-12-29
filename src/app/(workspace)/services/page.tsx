import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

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
      <div className="flex min-w-0 flex-1 flex-col">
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
      {!service.isOnlineBookable && (
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
          Counter only
        </span>
      )}
    </li>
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
        <p role="status" className="rounded-lg border p-3 text-sm">
          Service removed from the catalogue.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form action="/services" role="search" className="flex w-full max-w-sm gap-2">
          <input
            name="q"
            type="search"
            defaultValue={query.q ?? ""}
            placeholder="Find a service"
            aria-label="Find a service"
            className="h-9 flex-1 rounded-md border border-input bg-transparent px-3 text-sm"
          />
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        <div className="flex items-center gap-3">
          <Link
            href="/services/categories"
            className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            Categories
          </Link>
          {ctx.enabledModules.has("salon") && (
            <>
              <Link
                href="/services/packages"
                className="text-sm text-muted-foreground underline-offset-4 hover:underline"
              >
                Packages
              </Link>
              <Link
                href="/services/memberships"
                className="text-sm text-muted-foreground underline-offset-4 hover:underline"
              >
                Memberships
              </Link>
            </>
          )}
          {ctx.enabledModules.has("clinic") && (
            <Link
              href="/services/consultation-types"
              className="text-sm text-muted-foreground underline-offset-4 hover:underline"
            >
              Consultation types
            </Link>
          )}
          {(ctx.permissions.has("core.import_export.view") ||
            ctx.permissions.has("core.import_export.export")) && (
            <Link
              href="/import-export?entity=services"
              className="text-sm text-muted-foreground underline-offset-4 hover:underline"
            >
              Import / export
            </Link>
          )}
          {access.canCreate && (
            <Button asChild size="sm">
              <Link href="/services/new">Add service</Link>
            </Button>
          )}
        </div>
      </div>

      {groups.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          {query.q
            ? "No service matches."
            : access.canCreate
              ? "No services yet. Add what you offer, with its duration and price."
              : "No services in the catalogue yet."}
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.key} className="flex flex-col gap-2">
            <h2 className="text-sm font-medium text-muted-foreground">{group.title}</h2>
            <ul className="flex flex-col divide-y rounded-lg border">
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
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Services</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Services searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
