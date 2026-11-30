"use client";

// Business and branch switchers (§3.3). Shows a plain label when there is
// nothing to choose between.
import { useTransition } from "react";
import { toast } from "sonner";

import type { ActiveContext, Workspace } from "@/modules/tenants";

import { switchWorkspaceAction } from "./workspace-actions";

const selectClass =
  "h-8 max-w-48 truncate rounded-md border border-input bg-transparent px-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30";

export function WorkspaceSwitcher({
  workspaces,
  active,
}: {
  workspaces: Workspace[];
  active: ActiveContext;
}) {
  const [pending, startTransition] = useTransition();
  const current = workspaces.find((w) => w.tenantId === active.tenantId);
  if (!current) return null;

  function choose(tenantId: string, branchId: string | null) {
    startTransition(async () => {
      const result = await switchWorkspaceAction({ tenantId, branchId });
      if (!result.ok) toast.error(result.error.message);
    });
  }

  return (
    <div className="flex items-center gap-2 text-sm" data-testid="workspace-switcher">
      {workspaces.length > 1 ? (
        <select
          aria-label="Business"
          className={selectClass}
          value={current.tenantId}
          disabled={pending}
          onChange={(event) => choose(event.target.value, null)}
        >
          {workspaces.map((w) => (
            <option key={w.tenantId} value={w.tenantId} disabled={w.tenantStatus !== "active"}>
              {w.tenantStatus === "active" ? w.displayName : `${w.displayName} (suspended)`}
            </option>
          ))}
        </select>
      ) : (
        <span className="font-medium">{current.displayName}</span>
      )}

      {current.branches.length > 1 ? (
        <select
          aria-label="Branch"
          className={selectClass}
          value={active.branchId ?? ""}
          disabled={pending}
          onChange={(event) => choose(current.tenantId, event.target.value)}
        >
          {current.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      ) : current.branches[0] ? (
        <span className="text-muted-foreground">{current.branches[0].name}</span>
      ) : null}
    </div>
  );
}
