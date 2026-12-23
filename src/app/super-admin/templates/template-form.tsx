"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  previewVariables,
  renderMessage,
  renderText,
  unknownVariables,
} from "@/modules/notifications";

import { saveTemplateAction } from "./actions";

export interface PlatformTemplateRow {
  id: string;
  channel: string;
  subject: string;
  body: string;
  providerTemplateId: string | null;
  isActive: boolean;
  variables: string[];
}

const TEXTAREA =
  "rounded-md border border-input bg-transparent px-3 py-2 font-mono text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30";

const REGISTERED = (channel: string) => channel === "sms" || channel === "whatsapp";

/** One platform template: its text, its registration (SMS, WhatsApp), on or off; with a reason. */
export function TemplateForm({ template }: { template: PlatformTemplateRow }) {
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [providerTemplateId, setProviderTemplateId] = useState(template.providerTemplateId ?? "");
  const [isActive, setIsActive] = useState(template.isActive);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const registered = REGISTERED(template.channel);
  const id = `platform-template-${template.id}`;
  const unknown = unknownVariables(`${subject}\n${body}`, template.variables);
  const textChanged = subject.trim() !== template.subject || body.trim() !== template.body;
  const changed =
    textChanged ||
    providerTemplateId.trim() !== (template.providerTemplateId ?? "") ||
    isActive !== template.isActive;
  const values = previewVariables(template.variables);
  const message = registered ? renderMessage({ subject, body }, values) : null;

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const result = await saveTemplateAction(template.id, {
            subject,
            body,
            providerTemplateId: registered ? providerTemplateId : null,
            isActive,
            reason,
          });
          if (result.ok) {
            toast.success("Template saved");
            setReason("");
            setError(null);
          } else {
            setError(result.error.issues?.[0]?.message ?? result.error.message);
          }
        });
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        {template.channel === "email"
          ? "Subject"
          : template.channel === "in_app"
            ? "Title"
            : "Name"}
        <Input value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        Text
        <textarea
          id={`${id}-body`}
          rows={6}
          className={TEXTAREA}
          value={body}
          maxLength={template.channel === "whatsapp" ? 1024 : 10_000}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        Variables: {template.variables.map((v) => `{{${v}}}`).join(", ")}
      </p>
      {unknown.length > 0 && (
        <p role="alert" className="text-sm text-destructive">
          {unknown.map((v) => `{{${v}}}`).join(", ")} {unknown.length === 1 ? "isn't" : "aren't"}{" "}
          available for this event.
        </p>
      )}

      {registered && (
        <>
          <label className="flex flex-col gap-1.5 text-sm">
            {template.channel === "sms" ? "MSG91 template id" : "WhatsApp template name"}
            <Input
              value={providerTemplateId}
              maxLength={512}
              onChange={(e) => setProviderTemplateId(e.target.value)}
              className="max-w-sm font-mono"
              placeholder="Not registered"
            />
          </label>
          <p className="text-xs text-muted-foreground">
            {template.channel === "sms"
              ? "Register the text on DLT and MSG91 with the variables as ##name##, in this order: "
              : "Submit it to Meta with the variables as {{1}}, {{2}}, …, in this order: "}
            {message?.parameters.map((p) => p.name).join(", ") || "none"}. Until it is approved,
            leave this empty: nothing is sent and reminders use the other channels.
          </p>
          {textChanged && template.providerTemplateId && (
            <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">
              The registered template has the old text. Register the new text and enter its id, or
              clear the id until it is approved.
            </p>
          )}
        </>
      )}

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
        Used (when off, this message isn&apos;t sent)
      </label>

      <div className="rounded-md bg-muted p-3 text-sm">
        <p className="text-xs text-muted-foreground">Preview, with sample details</p>
        {!registered && <p className="font-medium">{renderText(subject, values)}</p>}
        <p className="whitespace-pre-line">{message?.text ?? renderText(body, values)}</p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-56 flex-1 flex-col gap-1.5 text-sm">
          Reason for the change
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </label>
        <Button
          type="submit"
          size="sm"
          disabled={pending || !changed || unknown.length > 0 || reason.trim().length < 3}
        >
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
