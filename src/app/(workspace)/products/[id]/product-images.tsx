"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { UpgradeLink, upgradeUrlOf } from "@/components/shared/upgrade-link";
import { Button } from "@/components/ui/button";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { apiFetch } from "@/lib/query";
import { acceptFor, fileProblem, sniffFileType } from "@/modules/core";
import type { StoredFile, UploadTicket } from "@/modules/core/server";

const PURPOSE = "product_image";

/**
 * Checks a picked image (type, size, and what its first bytes really are),
 * gets a signed upload URL, sends the bytes straight to Storage and records
 * the upload. The server checks all of it again.
 */
async function upload(file: File, tenantId: string, productId: string): Promise<StoredFile> {
  const problem = fileProblem(PURPOSE, file);
  if (problem) throw new Error(problem);
  const bytes = await file.arrayBuffer();
  const type = sniffFileType(new Uint8Array(bytes.slice(0, 16)));
  if (type !== file.type) throw new Error("The file's content doesn't match its type.");

  const headers = { "x-tenant-id": tenantId };
  const ticket = await apiFetch<UploadTicket>("/api/v1/files/upload-url", {
    method: "POST",
    headers,
    json: { purpose: PURPOSE, entityId: productId, mime: type, size: file.size },
  });
  const { error } = await createSupabaseBrowserClient()
    .storage.from(ticket.bucket)
    .uploadToSignedUrl(ticket.path, ticket.token, bytes, { contentType: type });
  if (error) throw new Error("The upload failed. Check your connection and try again.");
  return apiFetch<StoredFile>("/api/v1/files", {
    method: "POST",
    headers,
    json: { purpose: PURPOSE, entityId: productId, path: ticket.path, name: file.name },
  });
}

/** A product's pictures, in the order they were added: the first is the main one. */
export function ProductImages({
  tenantId,
  productId,
  initial,
  canUpload,
}: {
  tenantId: string;
  productId: string;
  /** Newest first, as the files API lists them. */
  initial: StoredFile[];
  canUpload: boolean;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["files", PURPOSE, productId];
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The plan's file storage refused an upload: offer the plan page.
  const [limitError, setLimitError] = useState<unknown>(null);

  const files = useQuery({
    queryKey,
    queryFn: () =>
      apiFetch<StoredFile[]>(`/api/v1/files?purpose=${PURPOSE}&entityId=${productId}`, {
        headers: { "x-tenant-id": tenantId },
      }),
    initialData: initial,
  });
  const pictures = [...files.data].reverse();

  const uploads = useMutation({
    mutationFn: async (picked: File[]) => {
      const failed: string[] = [];
      let limited: unknown = null;
      for (const file of picked) {
        try {
          await upload(file, tenantId, productId);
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
      if (added > 0) toast.success(added === 1 ? "Picture added." : `${added} pictures added.`);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const remove = async (file: StoredFile) => {
    try {
      await apiFetch(`/api/v1/files/${file.id}`, {
        method: "DELETE",
        headers: { "x-tenant-id": tenantId },
      });
      toast.success("Picture removed.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The picture wasn't removed.");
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
            aria-label="Choose pictures to upload"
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
            {uploads.isPending ? "Uploading…" : "Add pictures"}
          </Button>
          <span className="text-xs text-muted-foreground">
            PNG, JPEG or WebP, up to 5 MB each. The first is the main picture.
          </span>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem} <UpgradeLink error={limitError} />
        </p>
      )}

      {pictures.length === 0 ? (
        <p className="text-sm text-muted-foreground">No pictures yet.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {pictures.map((file, index) => (
            <li key={file.id} className="flex flex-col gap-1">
              <a
                href={`/api/v1/files/${file.id}/content`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex aspect-square items-center justify-center overflow-hidden rounded-lg border bg-muted/40"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- redirects to a short-lived signed URL from private storage */}
                <img
                  src={`/api/v1/files/${file.id}/content`}
                  alt={index === 0 ? `Main picture: ${file.name}` : file.name}
                  loading="lazy"
                  className="max-h-full max-w-full object-contain"
                />
              </a>
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">{index === 0 ? "Main" : file.name}</span>
                {canUpload && (
                  <ConfirmDialog
                    title="Remove this picture?"
                    description={`“${file.name}” will no longer show for this product.`}
                    confirmLabel="Remove"
                    onConfirm={() => remove(file)}
                    trigger={
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Remove ${file.name}`}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    }
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
