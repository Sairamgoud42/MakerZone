import type { Metadata } from "next";
import { Suspense } from "react";

import { StatusBadge } from "@/components/shared/status-badge";
import { PageHeader } from "@/components/shared/page-header";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { listModules, type AdminModule } from "@/modules/saas/server";

import { humanise } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";
import {
  ActiveToggle,
  AddDependency,
  DescriptionEditor,
  RemoveDependency,
} from "./module-controls";

export const metadata: Metadata = { title: "Modules" };

const KIND_LABEL: Record<AdminModule["kind"], string> = {
  platform: "Platform (always on)",
  core: "Core (always on)",
  sellable: "Sellable",
  addon: "Add-on",
};

function ModuleCard({
  m,
  names,
  editable,
  all,
}: {
  m: AdminModule;
  names: Map<string, string>;
  editable: boolean;
  all: AdminModule[];
}) {
  const name = (key: string) => names.get(key) ?? key;
  const addable = all.filter((o) => o.key !== m.key && !m.requires.some((r) => r.key === o.key));

  return (
    <article
      className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs"
      aria-labelledby={`module-${m.key}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 id={`module-${m.key}`} className="font-heading text-base font-semibold">
            {m.name}{" "}
            <span className="font-mono text-xs font-normal text-muted-foreground">{m.key}</span>
          </h2>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {KIND_LABEL[m.kind]} · {m.release}
            <StatusBadge tone={m.isActive ? "success" : "warning"}>
              {m.isActive ? "On" : "Off for every business"}
            </StatusBadge>
          </p>
        </div>
        {editable && (
          <div className="flex items-center gap-1">
            <DescriptionEditor moduleKey={m.key} description={m.description} />
            {!m.isCore && (
              <ActiveToggle
                moduleKey={m.key}
                name={m.name}
                isActive={m.isActive}
                entitled={m.tenantsEntitled}
              />
            )}
          </div>
        )}
      </div>

      <p className="text-sm">
        {m.description ?? <span className="text-muted-foreground">No description yet.</span>}
      </p>

      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
        <dt className="text-muted-foreground">Needs</dt>
        <dd className="flex flex-wrap items-center gap-1.5">
          {m.requires.length === 0 && <span className="text-muted-foreground">Nothing</span>}
          {m.requires.map((r) => (
            <span
              key={r.key}
              className="inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2 py-0.5 text-xs"
            >
              {name(r.key)}
              <span className="text-muted-foreground">
                {r.type === "hard" ? "required" : "optional"}
              </span>
              {editable && (
                <RemoveDependency moduleKey={m.key} requires={r.key} label={name(r.key)} />
              )}
            </span>
          ))}
        </dd>
        {editable && (
          <>
            <dt className="sr-only">Add a dependency</dt>
            <dd className="sm:col-start-2">
              <AddDependency
                moduleKey={m.key}
                options={addable.map((o) => ({ key: o.key, name: o.name }))}
              />
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Needed by</dt>
        <dd>
          {m.requiredBy.length === 0
            ? "—"
            : m.requiredBy
                .map((r) => `${name(r.key)}${r.type === "soft" ? " (optional)" : ""}`)
                .join(", ")}
        </dd>
        <dt className="text-muted-foreground">In plans</dt>
        <dd>
          {m.plans.length === 0
            ? m.isCore
              ? "Every plan"
              : "—"
            : m.plans.map(humanise).join(", ")}
        </dd>
        <dt className="text-muted-foreground">Businesses</dt>
        <dd className="tabular-nums">
          {m.tenantsEntitled} entitled · {m.tenantsEnabled} using it
        </dd>
      </dl>
    </article>
  );
}

async function Modules() {
  const ctx = await requireAdminPage();
  const modules = await listModules(ctx.client);
  const names = new Map(modules.map((m) => [m.key, m.name]));
  const editable = ctx.role === "super_admin";

  return (
    <div className="flex flex-col gap-3">
      {modules.map((m) => (
        <ModuleCard key={m.key} m={m} names={names} editable={editable} all={modules} />
      ))}
    </div>
  );
}

export default function ModulesPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Modules"
        description={
          <>
            Names, kinds and releases come from the code registry. Descriptions, switching modules
            on or off, and dependencies are managed here.
          </>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Modules />
      </Suspense>
    </PageContainer>
  );
}
