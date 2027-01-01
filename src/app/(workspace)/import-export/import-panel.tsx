"use client";

import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { apiFetch, isApiError } from "@/lib/query";
import { IMPORT_ENTITY_LABELS, IMPORT_MAX_ROWS, type ImportEntity } from "@/modules/core";
import type { ImportJob } from "@/modules/core/server";

const NUMBER = new Intl.NumberFormat("en-IN");
const plural = (n: number, one: string, many: string) =>
  `${NUMBER.format(n)} ${n === 1 ? one : many}`;

/** The outcome once run (the problems are listed below it). */
function ImportResult({ job }: { job: ImportJob }) {
  if (job.status === "validated") return null;
  const tone =
    job.status === "completed"
      ? "border-success/40 text-success"
      : job.status === "partially_completed"
        ? "border-warning/40"
        : "border-destructive/50 text-destructive";
  return (
    <p role="status" className={`rounded-lg border p-3 text-sm ${tone}`}>
      {job.status === "cancelled"
        ? "This import was dropped."
        : `${plural(job.rowsSucceeded, "row", "rows")} imported, ${plural(job.rowsFailed, "row", "rows")} not.`}
    </p>
  );
}

/** Check a file (nothing is imported), look at the preview and problems, then import or drop it. */
export function ImportPanel({
  tenantId,
  entities,
  initialEntity,
}: {
  tenantId: string;
  /** The records this person may import. */
  entities: ImportEntity[];
  initialEntity: ImportEntity;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [entity, setEntity] = useState<ImportEntity>(initialEntity);
  const [job, setJob] = useState<ImportJob | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const headers = { "x-tenant-id": tenantId };

  const check = (file: File) =>
    startTransition(async () => {
      setProblem(null);
      setJob(null);
      const body = new FormData();
      body.set("entity", entity);
      body.set("file", file);
      try {
        setJob(await apiFetch<ImportJob>("/api/v1/imports", { method: "POST", headers, body }));
        router.refresh();
      } catch (error) {
        setProblem(isApiError(error) ? error.message : "The file couldn't be checked. Try again.");
      }
    });

  const run = () =>
    startTransition(async () => {
      if (!job) return;
      try {
        const done = await apiFetch<ImportJob>(`/api/v1/imports/${job.id}/commit`, {
          method: "POST",
          headers,
        });
        setJob(done);
        toast.success(`${plural(done.rowsSucceeded, "row", "rows")} imported.`);
        router.refresh();
      } catch (error) {
        setProblem(isApiError(error) ? error.message : "The import didn't run. Try again.");
      }
    });

  const drop = () =>
    startTransition(async () => {
      if (!job) return;
      try {
        await apiFetch(`/api/v1/imports/${job.id}/cancel`, { method: "POST", headers });
      } catch {
        // Already gone or run: the history shows what happened.
      }
      setJob(null);
      router.refresh();
    });

  const label = IMPORT_ENTITY_LABELS[entity].toLowerCase();
  const template = `/api/v1/imports/templates/${entity}`;

  return (
    <div className="flex flex-col gap-4">
      {entities.length > 1 && (
        <div
          role="radiogroup"
          aria-label="What to import"
          className="flex w-fit gap-0.5 rounded-lg border bg-muted/60 p-0.5 text-sm"
        >
          {entities.map((e) => (
            <button
              key={e}
              type="button"
              role="radio"
              aria-checked={entity === e}
              disabled={pending || (job !== null && job.status === "validated")}
              onClick={() => {
                setEntity(e);
                setJob(null);
                setProblem(null);
              }}
              className="h-7 rounded-md px-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50 aria-checked:bg-card aria-checked:font-medium aria-checked:text-foreground aria-checked:shadow-xs"
            >
              {IMPORT_ENTITY_LABELS[e]}
            </button>
          ))}
        </div>
      )}

      <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm">
        <li>
          <span>
            Download the template and fill in{" "}
            {entity === "opening_stock"
              ? "what each warehouse holds now, one item per row"
              : `your ${label}, one per row`}
            .
          </span>
          <span className="mt-2 flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <a href={`${template}?format=xlsx`}>
                <FileSpreadsheet aria-hidden />
                Excel template
              </a>
            </Button>
            <Button asChild size="sm" variant="outline">
              <a href={`${template}?format=csv`}>
                <Download aria-hidden />
                CSV template
              </a>
            </Button>
          </span>
        </li>
        <li>
          <span>
            Upload it to check it. Nothing is imported until you confirm. Up to{" "}
            {NUMBER.format(IMPORT_MAX_ROWS)} rows, 4 MB.
          </span>
          <span className="mt-2 flex items-center gap-2">
            <input
              ref={input}
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              aria-label={`Choose a file of ${label}`}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) check(file);
              }}
            />
            <Button
              type="button"
              size="sm"
              disabled={pending}
              onClick={() => input.current?.click()}
            >
              <Upload aria-hidden />
              {pending && !job ? "Checking…" : "Choose a file"}
            </Button>
          </span>
        </li>
      </ol>

      {problem && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/50 p-3 text-sm text-destructive"
        >
          {problem}
        </p>
      )}

      {job && (
        <section
          aria-label="Check result"
          className="flex flex-col gap-3 rounded-xl border bg-card p-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-medium">{job.fileName ?? "Your file"}</h3>
            <p className="text-sm text-muted-foreground">
              {plural(job.rowsTotal, "row", "rows")} · {plural(job.rowsReady, "ready", "ready")}
              {job.problemCount > 0 && ` · ${plural(job.problemCount, "problem", "problems")}`}
            </p>
          </div>

          <ImportResult job={job} />

          {job.status === "validated" && job.preview.rows.length > 0 && (
            <Table>
              <caption className="caption-top border-b px-4 py-2 text-left text-xs text-muted-foreground">
                The first rows that will be imported
              </caption>
              <TableHeader>
                <TableRow>
                  {job.preview.columns.map((c) => (
                    <TableHead key={c} scope="col">
                      {c}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {job.preview.rows.map((row) => (
                  <TableRow key={row[0]}>
                    {row.map((cell, i) => (
                      <TableCell key={i}>{cell}</TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          {job.problems.length > 0 && (
            <div className="flex flex-col gap-1 text-sm">
              <p className="font-medium">
                {job.status === "validated" ? "These rows will be skipped:" : "Problems:"}{" "}
                <a href={`/api/v1/imports/${job.id}/errors`} className="font-normal underline">
                  download all (CSV)
                </a>
              </p>
              <ul className="max-h-64 overflow-y-auto rounded-md border text-xs">
                {job.problems.map((p, i) => (
                  <li key={i} className="flex gap-3 border-b px-2 py-1 last:border-0">
                    <span className="w-14 shrink-0 text-muted-foreground">Row {p.line}</span>
                    {p.column && <span className="w-28 shrink-0 font-medium">{p.column}</span>}
                    <span>{p.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {job.status === "validated" && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" disabled={pending} onClick={drop}>
                Drop this file
              </Button>
              <Button type="button" disabled={pending || job.rowsReady === 0} onClick={run}>
                {pending ? "Importing…" : `Import ${plural(job.rowsReady, "row", "rows")}`}
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
