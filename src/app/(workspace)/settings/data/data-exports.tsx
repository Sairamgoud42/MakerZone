"use client";

import { Download, HardDriveDownload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/forms/form-error";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/format-bytes";
import {
  DATA_EXPORT_STATUS_LABEL,
  dataExportPartHref,
  isExportOpen,
  type DataExport,
  type DataExportStatus,
} from "@/modules/privacy";

import { requestDataExportAction } from "./actions";

const TONE: Record<DataExportStatus, StatusTone> = {
  requested: "info",
  processing: "info",
  ready: "success",
  failed: "danger",
  expired: "neutral",
};

/** While an export is being prepared, the page looks again this often. */
const REFRESH_MS = 10_000;

export function RequestExportButton({ disabled }: { disabled: boolean }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const onClick = () =>
    startTransition(async () => {
      setError(null);
      const result = await requestDataExportAction();
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      toast.success("Export asked for. We'll tell you when it's ready.");
    });

  return (
    <div className="flex flex-col items-start gap-2">
      <FormError message={error ?? undefined} />
      <Button onClick={onClick} disabled={disabled || pending} data-testid="request-export">
        <HardDriveDownload aria-hidden />
        {pending ? "Asking…" : "Export all data"}
      </Button>
    </div>
  );
}

export function DataExportList({ exports, timeZone }: { exports: DataExport[]; timeZone: string }) {
  const router = useRouter();
  const open = exports.some(isExportOpen);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [open, router]);

  if (exports.length === 0) {
    return <EmptyState icon={HardDriveDownload}>No exports yet.</EmptyState>;
  }
  const when = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  return (
    <ul className="flex flex-col gap-3" data-testid="data-exports">
      {exports.map((e) => (
        <li key={e.id} className="flex flex-col gap-3 rounded-lg border p-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusBadge tone={TONE[e.status]}>{DATA_EXPORT_STATUS_LABEL[e.status]}</StatusBadge>
            <span className="text-sm">
              Asked for {when.format(new Date(e.requestedAt))}
              {e.requestedBy ? ` by ${e.requestedBy}` : ""}
            </span>
          </div>
          {isExportOpen(e) && (
            <p className="text-sm text-muted-foreground">
              Being prepared. Small businesses wait a minute or two; we&apos;ll tell you by email
              when it&apos;s ready.
            </p>
          )}
          {e.status === "failed" && e.error && (
            <p className="text-sm text-destructive">{e.error}</p>
          )}
          {e.status === "ready" && e.summary && (
            <p className="text-sm text-muted-foreground">
              {e.summary.rows.toLocaleString("en-IN")} records from {e.summary.tables} tables
              {e.summary.files > 0 ? `, ${e.summary.files.toLocaleString("en-IN")} files` : ""}
              {e.summary.missingFiles > 0
                ? ` (${e.summary.missingFiles} files could not be found)`
                : ""}
              .{e.expiresAt ? ` Download by ${when.format(new Date(e.expiresAt))}.` : ""}
            </p>
          )}
          {e.parts.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {e.parts.map((part) => (
                <Button key={part.number} asChild variant="outline" size="sm">
                  <a href={dataExportPartHref(e.id, part.number)} download>
                    <Download aria-hidden />
                    {e.parts.length > 1
                      ? `Part ${part.number} of ${e.parts.length}`
                      : "Download ZIP"}{" "}
                    ({formatBytes(part.sizeBytes)})
                  </a>
                </Button>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
