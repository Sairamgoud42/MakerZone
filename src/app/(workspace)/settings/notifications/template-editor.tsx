"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, apiFetch } from "@/lib/query";
import { previewVariables, renderEmail, unknownVariables } from "@/modules/notifications";

export interface TemplateRow {
  eventKey: string;
  channel: string;
  locale: string;
  label: string;
  description: string;
  variables: string[];
  default: { subject: string; body: string };
  custom: { subject: string; body: string; updatedAt: string } | null;
}

const TEXTAREA =
  "rounded-md border border-input bg-transparent px-3 py-2 font-mono text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30";

const fieldError = (error: unknown, field: string): string | null => {
  if (!(error instanceof ApiError)) return null;
  const issues = error.details?.issues as { path: string; message: string }[] | undefined;
  return issues?.find((i) => i.path === field)?.message ?? null;
};

/** The emails customers get (Task 10.3): the business's own text, or the default. */
export function TemplateEditor({
  tenantId,
  businessName,
  initial,
  canEdit,
}: {
  tenantId: string;
  businessName: string;
  initial: TemplateRow[];
  canEdit: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      {initial.map((t) => (
        <TemplateForm
          key={`${t.eventKey}:${t.channel}:${t.locale}`}
          tenantId={tenantId}
          businessName={businessName}
          initial={t}
          canEdit={canEdit}
        />
      ))}
    </div>
  );
}

function TemplateForm({
  tenantId,
  businessName,
  initial,
  canEdit,
}: {
  tenantId: string;
  businessName: string;
  initial: TemplateRow;
  canEdit: boolean;
}) {
  const [row, setRow] = useState(initial);
  const current = row.custom ?? row.default;
  const [subject, setSubject] = useState(current.subject);
  const [body, setBody] = useState(current.body);

  const path = `/api/v1/notification-templates/${row.eventKey}/${row.channel}`;
  const headers = { "x-tenant-id": tenantId };
  const show = (saved: TemplateRow) => {
    setRow(saved);
    const text = saved.custom ?? saved.default;
    setSubject(text.subject);
    setBody(text.body);
  };
  const save = useMutation({
    mutationFn: () =>
      apiFetch<{ data: TemplateRow }>(path, {
        method: "PUT",
        headers,
        json: { locale: row.locale, subject, body },
      }).then((r) => r.data),
    onSuccess: (saved) => {
      show(saved);
      toast.success(`${row.label}: your text is used from now on.`);
    },
  });
  const reset = useMutation({
    mutationFn: () =>
      apiFetch<{ data: TemplateRow }>(`${path}?locale=${encodeURIComponent(row.locale)}`, {
        method: "DELETE",
        headers,
      }).then((r) => r.data),
    onSuccess: (saved) => {
      save.reset();
      show(saved);
      toast.success(`${row.label}: back to the default text.`);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "The change wasn't saved."),
  });

  const id = `template-${row.eventKey.replaceAll(".", "-")}-${row.channel}-${row.locale}`;
  const unknown = unknownVariables(`${subject}\n${body}`, row.variables);
  const changed = subject.trim() !== current.subject || body.trim() !== current.body;
  const pending = save.isPending || reset.isPending;
  const preview = renderEmail({ subject, body }, previewVariables(row.variables, businessName), {
    businessName,
  });
  const subjectError = fieldError(save.error, "subject");
  const bodyError = fieldError(save.error, "body");

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`${id}-title`} className="font-medium">
          {row.label}
        </h3>
        <span className="text-xs text-muted-foreground">
          {row.custom ? "Your text" : "Default text"}
        </span>
      </div>
      {row.description && <p className="text-sm text-muted-foreground">{row.description}</p>}

      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-subject`}>Subject</Label>
          <Input
            id={`${id}-subject`}
            value={subject}
            maxLength={200}
            disabled={!canEdit || pending}
            aria-invalid={subjectError ? true : undefined}
            onChange={(e) => setSubject(e.target.value)}
          />
          {subjectError && <p className="text-sm text-destructive">{subjectError}</p>}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-body`}>Message</Label>
          <textarea
            id={`${id}-body`}
            rows={8}
            className={TEXTAREA}
            value={body}
            maxLength={10_000}
            disabled={!canEdit || pending}
            aria-invalid={bodyError || unknown.length > 0 ? true : undefined}
            aria-describedby={`${id}-variables`}
            onChange={(e) => setBody(e.target.value)}
          />
          {bodyError && <p className="text-sm text-destructive">{bodyError}</p>}
          <p id={`${id}-variables`} className="text-sm text-muted-foreground">
            You can use {row.variables.map((v) => `{{${v}}}`).join(", ")}.
          </p>
          {unknown.length > 0 && (
            <p role="alert" className="text-sm text-destructive">
              {unknown.map((v) => `{{${v}}}`).join(", ")}{" "}
              {unknown.length === 1 ? "isn't" : "aren't"} available in this message.
            </p>
          )}
        </div>

        <div
          aria-label="Preview"
          role="group"
          className="flex flex-col gap-1 rounded-md bg-muted p-3"
        >
          <p className="text-xs text-muted-foreground">Preview, with sample details</p>
          <p className="text-sm font-medium">{preview.subject}</p>
          <p className="text-sm whitespace-pre-line">{preview.text}</p>
        </div>

        {save.error && !subjectError && !bodyError && (
          <p role="alert" className="text-sm text-destructive">
            {save.error.message}
          </p>
        )}
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={pending || !changed || unknown.length > 0}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
            {row.custom && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => reset.mutate()}
              >
                Use the default text
              </Button>
            )}
          </div>
        )}
      </form>
    </section>
  );
}
