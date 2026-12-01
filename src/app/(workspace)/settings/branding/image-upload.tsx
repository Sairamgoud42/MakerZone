"use client";

import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import {
  BRANDING_BUCKET,
  BRANDING_FILE_RULES,
  brandingFilePath,
  brandingFileProblem,
  type BrandingFileKind,
} from "@/modules/tenants";

import { attachBrandingFileAction, removeBrandingFileAction } from "./actions";

/**
 * Logo / favicon picker. The browser uploads straight to the business's
 * private branding folder (no file passes through our server), then the
 * Server Action attaches it; the database re-checks the stored type and size.
 */
export function ImageUpload({
  kind,
  tenantId,
  currentUrl,
  disabled,
}: {
  kind: BrandingFileKind;
  tenantId: string;
  currentUrl: string | null;
  disabled: boolean;
}) {
  const rule = BRANDING_FILE_RULES[kind];
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, startTransition] = useTransition();
  const busy = uploading || pending;
  const messageId = `${kind}-message`;

  const upload = async (file: File) => {
    const reason = brandingFileProblem(kind, file);
    setProblem(reason);
    if (reason) return;

    setUploading(true);
    const path = brandingFilePath(tenantId, kind, file.type, crypto.randomUUID());
    const { error } = await createSupabaseBrowserClient()
      .storage.from(BRANDING_BUCKET)
      .upload(path, file, { contentType: file.type, upsert: false });
    setUploading(false);
    if (error) {
      setProblem("The upload failed. Check your connection and try again.");
      return;
    }
    startTransition(async () => {
      const result = await attachBrandingFileAction(kind, { path });
      if (!result.ok) {
        setProblem(result.error.message);
        return;
      }
      toast.success(`${rule.label} updated.`);
    });
  };

  const remove = () =>
    startTransition(async () => {
      const result = await removeBrandingFileAction(kind);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      setProblem(null);
      toast.success(`${rule.label} removed.`);
    });

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <div
        className={
          kind === "logo"
            ? "flex h-20 w-40 shrink-0 items-center justify-center rounded-lg border bg-muted/40 p-2"
            : "flex size-16 shrink-0 items-center justify-center rounded-lg border bg-muted/40 p-2"
        }
      >
        {currentUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL from private storage
          <img
            src={currentUrl}
            alt={`Current ${rule.label.toLowerCase()}`}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <span className="text-xs text-muted-foreground">No {rule.label.toLowerCase()}</span>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            type="file"
            className="sr-only"
            id={`${kind}-file`}
            accept={Object.keys(rule.types).join(",")}
            aria-describedby={messageId}
            disabled={disabled || busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void upload(file);
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || busy}
            onClick={() => input.current?.click()}
          >
            {uploading
              ? "Uploading…"
              : pending
                ? "Saving…"
                : currentUrl
                  ? `Replace ${rule.label.toLowerCase()}`
                  : `Upload ${rule.label.toLowerCase()}`}
          </Button>
          {currentUrl && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled || busy}
              onClick={remove}
            >
              Remove
            </Button>
          )}
        </div>
        <p
          id={messageId}
          role={problem ? "alert" : undefined}
          className={problem ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
        >
          {problem ?? rule.hint}
        </p>
      </div>
    </div>
  );
}
