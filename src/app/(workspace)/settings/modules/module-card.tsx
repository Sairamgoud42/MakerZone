"use client";

import { Lock } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { switchModuleAction } from "./actions";

export interface ModuleCardData {
  key: string;
  name: string;
  blurb: string | null;
  state: "on" | "off" | "not_in_plan";
  laterRelease: boolean;
  /** Names of modules turned on with this one. */
  alsoTurnsOn: string[];
  /** Names of active modules that need this one. */
  neededBy: string[];
}

const join = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export function ModuleCard({ module, canManage }: { module: ModuleCardData; canManage: boolean }) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const switchButton = useRef<HTMLButtonElement>(null);
  const on = module.state === "on";

  const run = (enabled: boolean) =>
    startTransition(async () => {
      const result = await switchModuleAction(module.key, enabled);
      setConfirming(false);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(
        enabled
          ? `${module.name} is on${module.alsoTurnsOn.length ? `, with ${join(module.alsoTurnsOn)}` : ""}.`
          : `${module.name} is off. Its data is kept.`,
      );
    });

  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2 font-medium">
            {module.name}
            {on && <StatusBadge tone="success">On</StatusBadge>}
            {module.laterRelease && (
              <StatusBadge tone="neutral">Coming in a later release</StatusBadge>
            )}
          </span>
          {module.blurb && <span className="text-sm text-muted-foreground">{module.blurb}</span>}
          {module.state === "off" && module.alsoTurnsOn.length > 0 && (
            <span className="text-xs text-muted-foreground">
              Also turns on {join(module.alsoTurnsOn)}.
            </span>
          )}
          {on && module.neededBy.length > 0 && (
            <span className="text-xs text-muted-foreground">
              Needed by {join(module.neededBy)}.
            </span>
          )}
        </div>
        {canManage && module.state !== "not_in_plan" && (
          <Button
            ref={switchButton}
            variant={on ? "outline" : "default"}
            size="sm"
            disabled={pending || (on && module.neededBy.length > 0)}
            title={
              on && module.neededBy.length > 0
                ? `Turn off ${join(module.neededBy)} first.`
                : undefined
            }
            onClick={() => (on ? setConfirming(true) : run(true))}
          >
            {on ? "Turn off" : "Turn on"}
          </Button>
        )}
        {module.state === "not_in_plan" && (
          <StatusBadge tone="neutral" icon={Lock} className="shrink-0">
            Not in your plan
          </StatusBadge>
        )}
      </div>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent onCloseAutoFocus={() => switchButton.current?.focus()}>
          <DialogHeader>
            <DialogTitle>Turn off {module.name}?</DialogTitle>
            <DialogDescription>
              Its pages disappear for everyone in this business. Nothing is deleted: turn it on
              again to pick up where you left off.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button variant="destructive" disabled={pending} onClick={() => run(false)}>
              Turn off
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}
