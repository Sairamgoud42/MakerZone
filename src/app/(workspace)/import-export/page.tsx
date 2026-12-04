import { Download, FileSpreadsheet } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  IMPORT_ENTITIES,
  IMPORT_ENTITY_LABELS,
  importEntitySchema,
  type ImportEntity,
} from "@/modules/core";
import { listImportJobs, type ImportJobSummary, type ImportStatus } from "@/modules/core/server";

import { requireWorkspacePage } from "../_lib/require-workspace";
import { ImportPanel } from "./import-panel";

export const metadata: Metadata = { title: "Import & export" };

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
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th scope="col" className="py-2 pr-3 font-medium">
              When
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              What
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              File
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Result
            </th>
            <th scope="col" className="py-2 font-medium">
              Problems
            </th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr key={job.id} className="border-t">
              <td className="py-2 pr-3 whitespace-nowrap">
                {TIME.format(new Date(job.createdAt))}
              </td>
              <td className="py-2 pr-3">{IMPORT_ENTITY_LABELS[job.entity]}</td>
              <td className="max-w-48 truncate py-2 pr-3">{job.fileName ?? ""}</td>
              <td className="py-2 pr-3">
                {STATUS_LABELS[job.status]}
                {(job.status === "completed" || job.status === "partially_completed") && (
                  <span className="text-muted-foreground">
                    {" "}
                    · {job.rowsSucceeded} of {job.rowsTotal}
                  </span>
                )}
              </td>
              <td className="py-2">
                {job.problemCount > 0 ? (
                  <a href={`/api/v1/imports/${job.id}/errors`} className="underline">
                    {job.problemCount} (CSV)
                  </a>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
  const importable: ImportEntity[] =
    active && can("core.import_export.create")
      ? IMPORT_ENTITIES.filter((e) =>
          e === "customers"
            ? can("core.customer.create")
            : can("core.service.create") && ctx.membership.allBranches,
        )
      : [];
  const exportable = canExport
    ? IMPORT_ENTITIES.filter((e) =>
        can(e === "customers" ? "core.customer.view" : "core.service.view"),
      )
    : [];
  const asked = importEntitySchema.safeParse((await searchParams).entity);
  const initial = asked.success && importable.includes(asked.data) ? asked.data : importable[0];
  const jobs = canView ? await listImportJobs(ctx.client, ctx.tenant.id) : [];

  return (
    <>
      {importable.length > 0 && initial && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Import</h2>
            </CardTitle>
            <CardDescription>
              Add many {importable.map((e) => IMPORT_ENTITY_LABELS[e].toLowerCase()).join(" or ")}{" "}
              at once from Excel or CSV. Every row is checked like a form; rows with problems are
              skipped and listed.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ImportPanel tenantId={ctx.tenant.id} entities={importable} initialEntity={initial} />
          </CardContent>
        </Card>
      )}

      {exportable.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Export</h2>
            </CardTitle>
            <CardDescription>
              Everything, in the template&apos;s columns, so a file can be edited and imported
              again. Exports are recorded in the audit log.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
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
          </CardContent>
        </Card>
      )}

      {canView && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Recent imports</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <History jobs={jobs} />
          </CardContent>
        </Card>
      )}
    </>
  );
}

export default function ImportExportPage(props: PageProps<"/import-export">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Import &amp; export</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <ImportExport searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
