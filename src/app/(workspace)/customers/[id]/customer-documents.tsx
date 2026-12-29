"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, ImageIcon, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { UpgradeLink, upgradeUrlOf } from "@/components/shared/upgrade-link";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { apiFetch } from "@/lib/query";
import { acceptFor, fileProblem, formatBytes, sniffFileType } from "@/modules/core";
import type { StoredFile, UploadTicket } from "@/modules/core/server";

const PURPOSE = "customer_document";

const DATE = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

/**
 * Checks a picked file (type, size, and what its first bytes really are),
 * gets a signed upload URL, sends the bytes straight to Storage and records
 * the upload. The server checks all of it again.
 */
async function upload(file: File, tenantId: string, customerId: string): Promise<StoredFile> {
  const problem = fileProblem(PURPOSE, file);
  if (problem) throw new Error(problem);
  const bytes = await file.arrayBuffer();
  const type = sniffFileType(new Uint8Array(bytes.slice(0, 16)));
  if (type !== file.type) throw new Error("The file's content doesn't match its type.");

  const headers = { "x-tenant-id": tenantId };
  const ticket = await apiFetch<UploadTicket>("/api/v1/files/upload-url", {
    method: "POST",
    headers,
    json: { purpose: PURPOSE, entityId: customerId, mime: type, size: file.size },
  });
  const { error } = await createSupabaseBrowserClient()
    .storage.from(ticket.bucket)
    .uploadToSignedUrl(ticket.path, ticket.token, bytes, { contentType: type });
  if (error) throw new Error("The upload failed. Check your connection and try again.");
  return apiFetch<StoredFile>("/api/v1/files", {
    method: "POST",
    headers,
    json: { purpose: PURPOSE, entityId: customerId, path: ticket.path, name: file.name },
  });
}

function RemoveDocument({ file, onRemove }: { file: StoredFile; onRemove: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${file.name}`}>
          <Trash2 aria-hidden />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove this document?</DialogTitle>
          <DialogDescription>
            “{file.name}” will no longer be available from this customer.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              Keep it
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onRemove();
              setBusy(false);
              setOpen(false);
            }}
          >
            {busy ? "Removing…" : "Remove"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A customer's documents: ID proofs, consent forms, reports, photos. */
export function CustomerDocuments({
  tenantId,
  customerId,
  initial,
  canUpload,
}: {
  tenantId: string;
  customerId: string;
  initial: StoredFile[];
  canUpload: boolean;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["files", PURPOSE, customerId];
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The plan's file storage refused an upload: offer the plan page.
  const [limitError, setLimitError] = useState<unknown>(null);

  const files = useQuery({
    queryKey,
    queryFn: () =>
      apiFetch<StoredFile[]>(`/api/v1/files?purpose=${PURPOSE}&entityId=${customerId}`, {
        headers: { "x-tenant-id": tenantId },
      }),
    initialData: initial,
  });

  const uploads = useMutation({
    mutationFn: async (picked: File[]) => {
      const failed: string[] = [];
      let limited: unknown = null;
      for (const file of picked) {
        try {
          await upload(file, tenantId, customerId);
        } catch (error) {
          if (!limited && upgradeUrlOf(error)) limited = error;
          failed.push(`${file.name}: ${error instanceof Error ? error.message : "upload failed"}`);
        }
      }
      return { added: picked.length - failed.length, failed, limited };
    },
    onSuccess: ({ added, failed, limited }) => {
      setProblem(failed.length > 0 ? failed.join(" ") : null);
      setLimitError(limited);
      if (added > 0) toast.success(added === 1 ? "Document added." : `${added} documents added.`);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const remove = async (file: StoredFile) => {
    try {
      await apiFetch(`/api/v1/files/${file.id}`, {
        method: "DELETE",
        headers: { "x-tenant-id": tenantId },
      });
      toast.success("Document removed.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The document wasn't removed.");
    }
    await queryClient.invalidateQueries({ queryKey });
  };

  return (
    <div className="flex flex-col gap-3">
      {canUpload && (
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={input}
            type="file"
            multiple
            accept={acceptFor(PURPOSE)}
            className="sr-only"
            aria-label="Choose documents to upload"
            onChange={(e) => {
              const picked = [...(e.target.files ?? [])];
              e.target.value = "";
              if (picked.length > 0) uploads.mutate(picked);
            }}
          />
          <Button
            type="button"
            variant="outline"
            disabled={uploads.isPending}
            onClick={() => input.current?.click()}
          >
            <Upload aria-hidden />
            {uploads.isPending ? "Uploading…" : "Add documents"}
          </Button>
          <span className="text-xs text-muted-foreground">
            PDF, PNG, JPEG or WebP, up to 10 MB each.
          </span>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem} <UpgradeLink error={limitError} />
        </p>
      )}

      {files.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No documents yet.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {files.data.map((file) => {
            const Icon = file.mime === "application/pdf" ? FileText : ImageIcon;
            const href = `/api/v1/files/${file.id}/content`;
            return (
              <li key={file.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="truncate font-medium hover:underline"
                  >
                    {file.name}
                  </a>
                  <span className="text-xs text-muted-foreground">
                    {formatBytes(file.sizeBytes)} · {DATE.format(new Date(file.createdAt))}
                  </span>
                </div>
                <Button asChild size="icon-sm" variant="ghost">
                  <a href={`${href}?download=1`} aria-label={`Download ${file.name}`}>
                    <Download aria-hidden />
                  </a>
                </Button>
                {canUpload && <RemoveDocument file={file} onRemove={() => remove(file)} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
