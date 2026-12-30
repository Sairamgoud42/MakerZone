import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { moduleRegistry } from "@/modules/registry";
import { MODULE_BLURBS, moduleStatuses, type ModuleStatus } from "@/modules/tenants";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { ModuleCard } from "./module-card";

export const metadata: Metadata = { title: "Modules" };

const names = (keys: readonly string[]) =>
  keys.map((k) => moduleRegistry[k as ModuleStatus["key"]].name);

function Section({
  id,
  title,
  description,
  modules,
  enabled,
  canManage,
}: {
  id: string;
  title: string;
  description?: string;
  modules: ModuleStatus[];
  enabled: ReadonlySet<string>;
  canManage: boolean;
}) {
  if (modules.length === 0) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div>
        <h2 id={id} className="font-heading text-lg font-semibold">
          {title}
        </h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      <ul className="grid gap-3 lg:grid-cols-2">
        {modules.map((m) => (
          <ModuleCard
            key={m.key}
            canManage={canManage}
            module={{
              key: m.key,
              name: m.name,
              blurb: MODULE_BLURBS[m.key] ?? null,
              state: m.state,
              laterRelease: m.release !== "MVP",
              alsoTurnsOn: names(m.requires.filter((k) => !enabled.has(k))),
              neededBy: names(m.neededBy),
            }}
          />
        ))}
      </ul>
    </section>
  );
}

async function Modules() {
  const ctx = await requireWorkspacePage("/settings/modules");
  if (!ctx.permissions.has("business_admin.module.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the modules of this business.
      </p>
    );
  }
  const canManage =
    ctx.tenant.status === "active" &&
    ctx.permissions.has("business_admin.module.manage") &&
    ctx.membership.allBranches;
  const statuses = moduleStatuses(ctx);
  const props = { enabled: ctx.enabledModules, canManage };

  return (
    <div className="flex flex-col gap-8">
      <p className="max-w-2xl text-sm text-muted-foreground">
        Turn on what your business uses; menus and pages follow. Core features (customers,
        notifications, business settings) are always on. Turning a module off keeps its data.
      </p>
      <Section id="on" title="On" modules={statuses.filter((m) => m.state === "on")} {...props} />
      <Section
        id="available"
        title="Available in your plan"
        modules={statuses.filter((m) => m.state === "off")}
        {...props}
      />
      <Section
        id="upgrade"
        title="Not in your plan"
        description="Upgrade your plan to use these."
        modules={statuses.filter((m) => m.state === "not_in_plan")}
        {...props}
      />
    </div>
  );
}

export default function ModulesPage() {
  return (
    <PageContainer>
      <PageHeader title="Modules" />
      <Suspense fallback={<CardSkeleton />}>
        <Modules />
      </Suspense>
    </PageContainer>
  );
}
