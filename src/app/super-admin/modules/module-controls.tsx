"use client";

import { X } from "lucide-react";
import { useId, useState, useTransition } from "react";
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
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/http/action-result";
import type { DependencyType } from "@/modules/saas";

import { setDependencyAction, updateModuleAction } from "./actions";

function recomputed(result: { businessesRecomputed: number }) {
  const n = result.businessesRecomputed;
  return n === 0 ? "" : ` · ${n} business${n === 1 ? "" : "es"} updated`;
}

/** Runs an action and reports the outcome with a toast. */
function useRun() {
  const [pending, startTransition] = useTransition();
  const run = (
    action: () => Promise<ActionResult<{ businessesRecomputed: number }>>,
    success: string,
    onDone?: () => void,
  ) =>
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        toast.success(success + recomputed(result.data));
        onDone?.();
      } else {
        toast.error(result.error.message);
      }
    });
  return { pending, run };
}

export function ActiveToggle({
  moduleKey,
  name,
  isActive,
  entitled,
}: {
  moduleKey: string;
  name: string;
  isActive: boolean;
  entitled: number;
}) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useRun();
  const next = !isActive;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant={isActive ? "outline" : "default"}>
          {isActive ? "Switch off" : "Switch on"}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {next ? "Switch on" : "Switch off"} {name}?
          </DialogTitle>
          <DialogDescription>
            {next
              ? "Businesses whose plan or add-ons include it get it back straight away."
              : `No business can use it while it is off: ${entitled} business${entitled === 1 ? "" : "es"} lose access straight away. Their data is kept.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            variant={next ? "default" : "destructive"}
            disabled={pending}
            onClick={() =>
              run(
                () => updateModuleAction(moduleKey, { isActive: next }),
                `${name} switched ${next ? "on" : "off"}`,
                () => setOpen(false),
              )
            }
          >
            {pending ? "Saving…" : next ? "Switch on" : "Switch off"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DescriptionEditor({
  moduleKey,
  description,
}: {
  moduleKey: string;
  description: string | null;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(description ?? "");
  const { pending, run } = useRun();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setValue(description ?? "");
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          Edit description
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Description</DialogTitle>
          <DialogDescription>Shown to businesses on the plans and modules pages.</DialogDescription>
        </DialogHeader>
        <label htmlFor={id} className="sr-only">
          Description
        </label>
        <Textarea
          id={id}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          maxLength={500}
          rows={4}
        />
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            disabled={pending}
            onClick={() =>
              run(
                () => updateModuleAction(moduleKey, { description: value.trim() || null }),
                "Description saved",
                () => setOpen(false),
              )
            }
          >
            {pending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RemoveDependency({
  moduleKey,
  requires,
  label,
}: {
  moduleKey: string;
  requires: string;
  label: string;
}) {
  const { pending, run } = useRun();
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={`Remove dependency on ${label}`}
      className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
      onClick={() =>
        run(() => setDependencyAction(moduleKey, requires, null), `Dependency on ${label} removed`)
      }
    >
      <X aria-hidden className="size-3.5" />
    </button>
  );
}

export function AddDependency({
  moduleKey,
  options,
}: {
  moduleKey: string;
  options: { key: string; name: string }[];
}) {
  const [requires, setRequires] = useState("");
  const [type, setType] = useState<DependencyType>("hard");
  const { pending, run } = useRun();
  if (options.length === 0) return null;

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!requires) return;
        const name = options.find((o) => o.key === requires)?.name ?? requires;
        run(
          () => setDependencyAction(moduleKey, requires, type),
          `Now depends on ${name}`,
          () => setRequires(""),
        );
      }}
    >
      <NativeSelect
        aria-label="Module it depends on"
        value={requires}
        onChange={(event) => setRequires(event.target.value)}
      >
        <NativeSelectOption value="">Add a dependency…</NativeSelectOption>
        {options.map((o) => (
          <NativeSelectOption key={o.key} value={o.key}>
            {o.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <NativeSelect
        aria-label="Dependency type"
        value={type}
        onChange={(event) => setType(event.target.value as DependencyType)}
      >
        <NativeSelectOption value="hard">Hard (required)</NativeSelectOption>
        <NativeSelectOption value="soft">Soft (optional)</NativeSelectOption>
      </NativeSelect>
      <Button type="submit" size="sm" variant="outline" disabled={pending || !requires}>
        Add
      </Button>
    </form>
  );
}
