import { Download, FileSpreadsheet } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import {
  EXPORT_ENTITIES,
  IMPORT_ENTITIES,
  IMPORT_ENTITY_LABELS,
  importEntitySchema,
  type ImportEntity,
} from "@/modules/core";
import { listImportJobs, type ImportJobSummary, type ImportStatus } from "@/modules/core/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { ImportPanel } from "./import-panel";

export const metadata: Metadata = { title: "Import & export" };

const STATUS_TONES: Record<ImportStatus, StatusTone> = {
  validated: "info",
  completed: "success",
  partially_completed: "warning",
  failed: "danger",
  cancelled: "neutral",
};

const STATUS_LABELS: Record<ImportStatus, string> = {
  validated: "Checked, not imported",
  completed: "Imported",
  partially_completed: "Imported, with problems",
  failed: "Not imported",
  cancelled: "Dropped",
};

const TIME = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

function History({ jobs }: { jobs: ImportJobSummary[] }) {
  if (jobs.length === 0) return <p className="text-sm text-muted-foreground">No imports yet.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">When</TableHead>
          <TableHead scope="col">What</TableHead>
          <TableHead scope="col">File</TableHead>
          <TableHead scope="col">Result</TableHead>
          <TableHead scope="col">Problems</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {jobs.map((job) => (
          <TableRow key={job.id}>
            <TableCell className="whitespace-nowrap">
              {TIME.format(new Date(job.createdAt))}
            </TableCell>
            <TableCell>{IMPORT_ENTITY_LABELS[job.entity]}</TableCell>
            <TableCell className="max-w-48 truncate">{job.fileName ?? ""}</TableCell>
            <TableCell>
              <StatusBadge tone={STATUS_TONES[job.status]}>{STATUS_LABELS[job.status]}</StatusBadge>
              {(job.status === "completed" || job.status === "partially_completed") && (
                <span className="text-muted-foreground">
                  {" "}
                  · {job.rowsSucceeded} of {job.rowsTotal}
                </span>
              )}
            </TableCell>
            <TableCell>
              {job.problemCount > 0 ? (
                <a href={`/api/v1/imports/${job.id}/errors`} className="underline">
                  {job.problemCount} (CSV)
                </a>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

async function ImportExport({
  searchParams,
}: {
  searchParams: PageProps<"/import-export">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/import-export");
  const can = (permission: string) => ctx.permissions.has(permission);
  const canView = can("core.import_export.view");
  const canExport = can("core.import_export.export");
  if (!canView && !canExport) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to import or export.
      </p>
    );
  }

  const active = ctx.tenant.status === "active";
  const inventory = ctx.entitlements.inventory && ctx.enabledModules.has("inventory");
  const mayImport: Record<ImportEntity, boolean> = {
    customers: can("core.customer.create"),
    services: can("core.service.create") && ctx.membership.allBranches,
    opening_stock: Boolean(inventory) && can("inventory.stock.create"),
  };
  const importable: ImportEntity[] =
    active && can("core.import_export.create") ? IMPORT_ENTITIES.filter((e) => mayImport[e]) : [];
  const exportable = canExport
    ? EXPORT_ENTITIES.filter((e) =>
        can(e === "customers" ? "core.customer.view" : "core.service.view"),
      )
    : [];
  const asked = importEntitySchema.safeParse((await searchParams).entity);
  const initial = asked.success && importable.includes(asked.data) ? asked.data : importable[0];
  const jobs = canView ? await listImportJobs(ctx.client, ctx.tenant.id) : [];

  return (
    <>
      {importable.length > 0 && initial && (
        <SectionCard
          title="Import"
          description={
            <>
              Add many{" "}
              {new Intl.ListFormat("en-GB", { type: "disjunction" }).format(
                importable.map((e) => IMPORT_ENTITY_LABELS[e].toLowerCase()),
              )}{" "}
              at once from Excel or CSV. Every row is checked like a form; rows with problems are
              skipped and listed.
            </>
          }
        >
          <ImportPanel tenantId={ctx.tenant.id} entities={importable} initialEntity={initial} />
        </SectionCard>
      )}

      {exportable.length > 0 && (
        <SectionCard
          title="Export"
          description={
            <>
              Everything, in the template&apos;s columns, so a file can be edited and imported
              again. Exports are recorded in the audit log.
            </>
          }
          className="flex flex-col gap-3"
        >
          {exportable.map((e) => (
            <div key={e} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-24 font-medium">{IMPORT_ENTITY_LABELS[e]}</span>
              <Button asChild size="sm" variant="outline">
                <a href={`/api/v1/exports/${e}?format=xlsx`}>
                  <FileSpreadsheet aria-hidden />
                  Excel
                </a>
              </Button>
              <Button asChild size="sm" variant="outline">
                <a href={`/api/v1/exports/${e}?format=csv`}>
                  <Download aria-hidden />
                  CSV
                </a>
              </Button>
            </div>
          ))}
        </SectionCard>
      )}

      {canView && (
        <SectionCard title="Recent imports">
          <History jobs={jobs} />
        </SectionCard>
      )}
    </>
  );
}

export default function ImportExportPage(props: PageProps<"/import-export">) {
  return (
    <PageContainer>
      <PageHeader title={<>Import &amp; export</>} />
      <Suspense fallback={<CardSkeleton />}>
        <ImportExport searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
