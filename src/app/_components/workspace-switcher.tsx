"use client";

// Business and branch switchers (§3.3). Shows a plain label when there is
// nothing to choose between.
import { useTransition } from "react";
import { toast } from "sonner";

import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { ActiveContext, Workspace } from "@/modules/tenants";

import { switchWorkspaceAction } from "./workspace-actions";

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
    <div
      className="flex flex-wrap items-center gap-2 text-sm md:flex-nowrap"
      data-testid="workspace-switcher"
    >
      {workspaces.length > 1 ? (
        <NativeSelect
          aria-label="Business"
          className="max-w-48 min-w-0"
          value={current.tenantId}
          disabled={pending}
          onChange={(event) => choose(event.target.value, null)}
        >
          {workspaces.map((w) => (
            <NativeSelectOption
              key={w.tenantId}
              value={w.tenantId}
              disabled={w.tenantStatus !== "active"}
            >
              {w.tenantStatus === "active" ? w.displayName : `${w.displayName} (suspended)`}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : (
        <span className="font-medium">{current.displayName}</span>
      )}

      {current.branches.length > 1 ? (
        <NativeSelect
          aria-label="Branch"
          className="max-w-48 min-w-0"
          value={active.branchId ?? ""}
          disabled={pending}
          onChange={(event) => choose(current.tenantId, event.target.value)}
        >
          {current.branches.map((b) => (
            <NativeSelectOption key={b.id} value={b.id}>
              {b.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : current.branches[0] ? (
        <span className="text-muted-foreground">{current.branches[0].name}</span>
      ) : null}
    </div>
  );
}
