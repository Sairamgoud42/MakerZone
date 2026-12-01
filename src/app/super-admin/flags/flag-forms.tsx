"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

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
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/http/action-result";
import { FLAG_TYPES, type FlagType } from "@/modules/saas";

import {
  createFlagAction,
  deleteFlagAction,
  explainFlagAction,
  saveFlagAction,
  setFlagRuleAction,
} from "./actions";

const selectClass =
  "h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

export const TYPE_LABEL: Record<FlagType, string> = {
  release: "Release",
  beta: "Beta",
  ops: "Operations",
  kill_switch: "Kill switch",
};

function useRun() {
  const [pending, startTransition] = useTransition();
  const run = (
    action: () => Promise<ActionResult<unknown>>,
    success: string,
    onDone?: () => void,
  ) =>
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        toast.success(success);
        onDone?.();
      } else {
        toast.error(result.error.issues?.[0]?.message ?? result.error.message);
      }
    });
  return { pending, run };
}

export function NewFlagForm() {
  const [key, setKey] = useState("");
  const [type, setType] = useState<FlagType>("release");
  const [description, setDescription] = useState("");
  const { pending, run } = useRun();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        run(() => createFlagAction({ key, type, description }), "Flag created");
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        Key
        <Input
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="appointments.waitlist"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        Type
        <select
          value={type}
          onChange={(e) => setType(e.target.value as FlagType)}
          className={selectClass}
        >
          {FLAG_TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-64 flex-1 flex-col gap-1.5 text-sm">
        Description
        <Input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What it controls"
        />
      </label>
      <Button type="submit" disabled={pending || !key || !description.trim()}>
        New flag
      </Button>
    </form>
  );
}

export function FlagDetailsForm({
  flagKey,
  initial,
  modules,
}: {
  flagKey: string;
  initial: {
    description: string;
    type: FlagType;
    defaultEnabled: boolean;
    moduleKey: string | null;
  };
  modules: { key: string; name: string }[];
}) {
  const [form, setForm] = useState(initial);
  const { pending, run } = useRun();
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        run(() => saveFlagAction(flagKey, form), "Flag saved");
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        Description
        <Input
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
      </label>
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1.5 text-sm">
          Type
          <select
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value as FlagType })}
            className={selectClass}
          >
            {FLAG_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          Module
          <select
            value={form.moduleKey ?? ""}
            onChange={(e) => setForm({ ...form, moduleKey: e.target.value || null })}
            className={selectClass}
          >
            <option value="">None</option>
            {modules.map((m) => (
              <option key={m.key} value={m.key}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input
            type="checkbox"
            checked={form.defaultEnabled}
            onChange={(e) => setForm({ ...form, defaultEnabled: e.target.checked })}
          />
          On when no rule applies
        </label>
      </div>
      <div>
        <Button type="submit" size="sm" disabled={pending}>
          Save details
        </Button>
      </div>
    </form>
  );
}

export function GlobalRuleForm({
  flagKey,
  current,
}: {
  flagKey: string;
  current: { enabled: boolean; rolloutPercent: number | null } | null;
}) {
  const [state, setState] = useState<"none" | "on" | "off">(
    current ? (current.enabled ? "on" : "off") : "none",
  );
  const [rollout, setRollout] = useState(current?.rolloutPercent?.toString() ?? "");
  const [reason, setReason] = useState("");
  const { pending, run } = useRun();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () =>
            setFlagRuleAction(flagKey, {
              scope: "global",
              enabled: state === "none" ? null : state === "on",
              rolloutPercent: state === "none" || rollout.trim() === "" ? null : Number(rollout),
              reason,
            }),
          "Global rule saved",
        );
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        Everyone else
        <select
          value={state}
          onChange={(e) => setState(e.target.value as typeof state)}
          className={selectClass}
        >
          <option value="none">No global rule (use the default)</option>
          <option value="on">On</option>
          <option value="off">Off</option>
        </select>
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        Rollout %
        <Input
          type="number"
          min={0}
          max={100}
          value={rollout}
          onChange={(e) => setRollout(e.target.value)}
          placeholder="All"
          disabled={state === "none"}
          className="w-24"
        />
      </label>
      <label className="flex min-w-48 flex-1 flex-col gap-1.5 text-sm">
        Note (optional)
        <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why" />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        Save
      </Button>
    </form>
  );
}

export function PlanRuleSelect({
  flagKey,
  planKey,
  planName,
  current,
}: {
  flagKey: string;
  planKey: string;
  planName: string;
  current: boolean | null;
}) {
  const { pending, run } = useRun();
  const value = current === null ? "inherit" : current ? "on" : "off";
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      {planName}
      <select
        aria-label={`${planName} rule`}
        value={value}
        disabled={pending}
        onChange={(e) =>
          run(
            () =>
              setFlagRuleAction(flagKey, {
                scope: "plan",
                target: planKey,
                enabled: e.target.value === "inherit" ? null : e.target.value === "on",
              }),
            `${planName} rule saved`,
          )
        }
        className={`${selectClass} h-8`}
      >
        <option value="inherit">Follow the global rule</option>
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
    </label>
  );
}

export function BusinessRuleForm({ flagKey }: { flagKey: string }) {
  const [slug, setSlug] = useState("");
  const [enabled, setEnabled] = useState("on");
  const [reason, setReason] = useState("");
  const { pending, run } = useRun();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () =>
            setFlagRuleAction(flagKey, {
              scope: "tenant",
              target: slug,
              enabled: enabled === "on",
              reason,
            }),
          `Rule for ${slug} saved`,
          () => {
            setSlug("");
            setReason("");
          },
        );
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        Business address
        <Input
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          placeholder="glow-salon"
          className="h-8"
        />
      </label>
      <select
        aria-label="On or off"
        value={enabled}
        onChange={(e) => setEnabled(e.target.value)}
        className={`${selectClass} h-8`}
      >
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
      <label className="flex min-w-48 flex-1 flex-col gap-1.5 text-sm">
        Note (optional)
        <Input value={reason} onChange={(e) => setReason(e.target.value)} className="h-8" />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={pending || !slug.trim()}>
        Add
      </Button>
    </form>
  );
}

export function RemoveBusinessRule({ flagKey, slug }: { flagKey: string; slug: string }) {
  const { pending, run } = useRun();
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={() =>
        run(
          () => setFlagRuleAction(flagKey, { scope: "tenant", target: slug, enabled: null }),
          `Rule for ${slug} removed`,
        )
      }
    >
      Remove
    </Button>
  );
}

const DECIDED: Record<string, string> = {
  tenant: "its own business rule",
  plan: "the rule for its plan",
  global: "the global rule",
  rollout: "the global rollout (it is inside the percentage)",
  outside_rollout: "the default (it is outside the rollout percentage)",
  default: "the default (no rule applies)",
};

export function ExplainForm({ flagKey }: { flagKey: string }) {
  const [slug, setSlug] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          startTransition(async () => {
            const result = await explainFlagAction(flagKey, slug);
            setAnswer(
              result.ok
                ? `${result.data.business}: ${result.data.enabled ? "ON" : "OFF"}, decided by ${DECIDED[result.data.decidedBy]}${result.data.planKey ? ` (${result.data.planKey})` : ""}. Rollout bucket ${result.data.bucket}.`
                : result.error.message,
            );
          });
        }}
      >
        <label className="flex flex-col gap-1.5 text-sm">
          Business address
          <Input
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="glow-salon"
            className="h-8"
          />
        </label>
        <Button type="submit" size="sm" variant="outline" disabled={pending || !slug.trim()}>
          Check
        </Button>
      </form>
      {answer && (
        <p className="text-sm" role="status">
          {answer}
        </p>
      )}
    </div>
  );
}

export function DeleteFlag({ flagKey }: { flagKey: string }) {
  const [reason, setReason] = useState("");
  const { pending, run } = useRun();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="destructive">
          Delete flag
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {flagKey}?</DialogTitle>
          <DialogDescription>
            Its rules go with it. Code that still asks for the flag gets &quot;off&quot;. Delete
            only once the code no longer uses it.
          </DialogDescription>
        </DialogHeader>
        <Input
          aria-label="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Reason"
        />
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            variant="destructive"
            disabled={pending || reason.trim().length < 3}
            onClick={() => run(() => deleteFlagAction(flagKey, { reason }), "Flag deleted")}
          >
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
