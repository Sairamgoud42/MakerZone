"use client";

export interface AccessValue {
  roleIds: string[];
  allBranches: boolean;
  branchIds: string[];
}

export interface AccessOptions {
  roles: { id: string; name: string; description?: string | null }[];
  branches: { id: string; name: string }[];
  /** False for branch-scoped editors: they can only give their own branches. */
  canGiveAllBranches: boolean;
}

const toggle = (list: string[], id: string, on: boolean) =>
  on ? [...new Set([...list, id])] : list.filter((x) => x !== id);

/** Roles (one or more) and branch scope: used by the invite and edit-access dialogs. */
export function AccessFields({
  value,
  onChange,
  options,
  errors,
}: {
  value: AccessValue;
  onChange: (value: AccessValue) => void;
  options: AccessOptions;
  errors?: { roleIds?: string; branchIds?: string };
}) {
  const { roles, branches, canGiveAllBranches } = options;
  const set = (patch: Partial<AccessValue>) => onChange({ ...value, ...patch });

  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Roles</legend>
        {roles.map((role) => (
          <label key={role.id} className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={value.roleIds.includes(role.id)}
              onChange={(e) => set({ roleIds: toggle(value.roleIds, role.id, e.target.checked) })}
            />
            <span>
              {role.name}
              {role.description && (
                <span className="block text-xs text-muted-foreground">{role.description}</span>
              )}
            </span>
          </label>
        ))}
        {errors?.roleIds && <p className="text-sm text-destructive">{errors.roleIds}</p>}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Branches</legend>
        {canGiveAllBranches && (
          <div role="radiogroup" aria-label="Branch access" className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                className="size-4 accent-primary"
                checked={value.allBranches}
                onChange={() => set({ allBranches: true })}
              />
              All branches, including new ones
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                className="size-4 accent-primary"
                checked={!value.allBranches}
                onChange={() => set({ allBranches: false })}
              />
              Only these branches
            </label>
          </div>
        )}
        {!value.allBranches && (
          <div className={canGiveAllBranches ? "flex flex-col gap-2 pl-6" : "flex flex-col gap-2"}>
            {branches.map((branch) => (
              <label key={branch.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={value.branchIds.includes(branch.id)}
                  onChange={(e) =>
                    set({ branchIds: toggle(value.branchIds, branch.id, e.target.checked) })
                  }
                />
                {branch.name}
              </label>
            ))}
          </div>
        )}
        {errors?.branchIds && <p className="text-sm text-destructive">{errors.branchIds}</p>}
      </fieldset>
    </>
  );
}
