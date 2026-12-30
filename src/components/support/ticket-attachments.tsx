"use client";

import { Download, FileText, ImageIcon, Paperclip } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/query";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils";
import { formatBytes, sniffFileType } from "@/modules/core";
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENTS_PER_TICKET,
  attachmentProblem,
  type AttachmentUpload,
  type TicketAttachment,
} from "@/modules/support";

import type { TicketSide } from "./ticket-status";

/**
 * Checks a picked file (type, size, and what its first bytes really are),
 * gets a signed upload URL, sends the bytes straight to Storage and adds it
 * to the ticket. The server checks all of it again.
 */
async function upload(
  file: File,
  apiBase: string,
  headers: Record<string, string>,
  internal: boolean | undefined,
) {
  const problem = attachmentProblem(file);
  if (problem) throw new Error(problem);
  const bytes = await file.arrayBuffer();
  const type = sniffFileType(new Uint8Array(bytes.slice(0, 16)));
  if (type !== file.type) throw new Error("The file's content doesn't match its type.");

  const prepared = await apiFetch<AttachmentUpload>(`${apiBase}/attachments/upload-url`, {
    method: "POST",
    headers,
    json: { mime: type, size: file.size },
  });
  const { error } = await createSupabaseBrowserClient()
    .storage.from(prepared.bucket)
    .uploadToSignedUrl(prepared.path, prepared.token, bytes, { contentType: type });
  if (error) throw new Error("The upload failed. Check your connection and try again.");
  await apiFetch(`${apiBase}/attachments`, {
    method: "POST",
    headers,
    json: { path: prepared.path, name: file.name, ...(internal === undefined ? {} : { internal }) },
  });
}

/**
 * A ticket's files (Task 12.2): screenshots and PDFs from either side. The
 * business never gets support's internal files (the database leaves them
 * out). Links go through the API, which checks access on every click and
 * redirects to a 5-minute signed URL.
 */
export function TicketAttachments({
  attachments,
  side,
  timeZone,
  apiBase,
  tenantId,
  canAdd,
}: {
  attachments: readonly TicketAttachment[];
  side: TicketSide;
  timeZone: string;
  /** /api/v1/support/tickets/{id}, or the admin one. */
  apiBase: string;
  /** For the business's requests. */
  tenantId?: string;
  canAdd: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [internal, setInternal] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const when = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  const left = ATTACHMENTS_PER_TICKET - attachments.length;

  async function add(picked: File[]) {
    setProblem(null);
    if (picked.length > left) {
      setProblem(`A ticket takes at most ${ATTACHMENTS_PER_TICKET} files.`);
      return;
    }
    setBusy(true);
    const headers: Record<string, string> = tenantId ? { "x-tenant-id": tenantId } : {};
    const failed: string[] = [];
    for (const file of picked) {
      try {
        await upload(file, apiBase, headers, side === "support" ? internal : undefined);
      } catch (error) {
        failed.push(`${file.name}: ${error instanceof Error ? error.message : "it failed"}`);
      }
    }
    setBusy(false);
    if (failed.length > 0) setProblem(failed.join(" "));
    if (failed.length < picked.length) {
      const added = picked.length - failed.length;
      toast.success(added === 1 ? "File added" : `${added} files added`);
      router.refresh();
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {attachments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No files yet.</p>
      ) : (
        <ul aria-label="Files" className="flex flex-col divide-y">
          {attachments.map((file) => {
            const Icon = file.mime === "application/pdf" ? FileText : ImageIcon;
            const href = `${apiBase}/attachments/${file.id}/content`;
            const by =
              file.authorName ??
              (file.authorType === "support" ? "MakerZone support" : "Someone who left");
            return (
              <li
                key={file.id}
                className={cn(
                  "flex items-center gap-3 py-2",
                  file.isInternal &&
                    "rounded-md border border-dashed border-warning/50 bg-warning/5 px-2",
                )}
              >
                <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="truncate text-sm font-medium hover:underline"
                  >
                    {file.name}
                  </a>
                  <span className="text-xs text-muted-foreground">
                    {formatBytes(file.sizeBytes)} · {by} ·{" "}
                    <time dateTime={file.createdAt}>{when.format(new Date(file.createdAt))}</time>
                    {file.isInternal && (
                      <span className="font-medium text-warning">
                        {" "}
                        · Internal: the business doesn&apos;t see this
                      </span>
                    )}
                  </span>
                </div>
                <Button asChild size="icon-sm" variant="ghost">
                  <a href={`${href}?download=1`} aria-label={`Download ${file.name}`}>
                    <Download aria-hidden />
                  </a>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {canAdd && (
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept={ATTACHMENT_ACCEPT}
            aria-label="Choose files"
            onChange={(event) => {
              const picked = [...(event.target.files ?? [])];
              event.target.value = "";
              if (picked.length > 0) void add(picked);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || left <= 0}
            onClick={() => input.current?.click()}
          >
            <Paperclip aria-hidden />
            {busy ? "Adding…" : "Attach files"}
          </Button>
          {side === "support" && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={internal}
                onChange={(e) => setInternal(e.target.checked)}
                className="size-4"
              />
              Internal: only support sees them
            </label>
          )}
          <span className="text-xs text-muted-foreground">
            {left <= 0
              ? `This ticket has its ${ATTACHMENTS_PER_TICKET} files.`
              : "PDF, PNG, JPEG or WebP, up to 10 MB each."}
          </span>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
