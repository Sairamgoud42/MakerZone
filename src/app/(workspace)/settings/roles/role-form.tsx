"use client";

import Link from "next/link";
import { useId, useMemo, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  OWN_SCOPE_PERMISSIONS,
  ROLE_DESCRIPTION_MAX_LENGTH,
  ROLE_NAME_MAX_LENGTH,
  groupPermissions,
  resourceLabel,
  type RoleGrant,
} from "@/modules/tenants";

import { createRoleAction, updateRoleAction } from "./actions";

export interface RoleFormValues {
  name: string;
  description: string | null;
  permissions: RoleGrant[];
}

const ACTION_LABEL: Record<string, string> = {
  view: "View",
  create: "Create",
  update: "Edit",
  delete: "Delete",
  export: "Export",
  approve: "Approve",
  manage: "Manage",
};

type Problems = Partial<Record<"name" | "description" | "permissions" | "form", string>>;

/**
 * A custom role's name, description and permissions (Task 11.8). Permissions
 * the signed-in member doesn't hold can't be added, only taken away.
 */
export function RoleForm({
  roleId = null,
  initial,
  catalogue,
  held,
}: {
  /** The role being changed; a new role when null. */
  roleId?: string | null;
  initial: RoleFormValues;
  /** The permissions to choose from, in catalogue order. */
  catalogue: readonly string[];
  /** The permissions the signed-in member holds. */
  held: readonly string[];
}) {
  const id = useId();
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description ?? "");
  const [chosen, setChosen] = useState<Map<string, RoleGrant["scope"]>>(
    () => new Map(initial.permissions.map((p) => [p.key, p.scope])),
  );
  const [problems, setProblems] = useState<Problems>({});
  const [pending, startTransition] = useTransition();
  const holds = useMemo(() => new Set(held), [held]);
  const groups = useMemo(() => groupPermissions(catalogue), [catalogue]);

  const change = (update: (next: Map<string, RoleGrant["scope"]>) => void) =>
    setChosen((current) => {
      const next = new Map(current);
      update(next);
      return next;
    });
  const toggle = (key: string, on: boolean) =>
    change((next) => {
      if (on) next.set(key, "all");
      else next.delete(key);
    });

  const submit = () =>
    startTransition(async () => {
      setProblems({});
      const values = {
        name,
        description: description.trim() || null,
        permissions: catalogue
          .filter((key) => chosen.has(key))
          .map((key) => ({ key, scope: chosen.get(key) ?? "all" })),
      };
      const result = roleId
        ? await updateRoleAction(roleId, values)
        : await createRoleAction(values);
      if (result.ok) return;
      const found: Problems = {};
      for (const issue of result.error.issues ?? []) {
        const field = String(issue.path).split(".")[0];
        if (field === "name" || field === "description" || field === "permissions") {
          found[field] ??= issue.message;
        }
      }
      if (Object.keys(found).length === 0) found.form = result.error.message;
      setProblems(found);
    });

  return (
    <form
      aria-label={roleId ? "Change the role" : "New role"}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="flex max-w-3xl flex-col gap-6"
    >
      <Card>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={ROLE_NAME_MAX_LENGTH}
              placeholder="Front desk"
              aria-invalid={problems.name ? true : undefined}
              aria-describedby={problems.name ? `${id}-name-problem` : undefined}
              onChange={(e) => setName(e.target.value)}
              className="max-w-80"
            />
            {problems.name && (
              <p id={`${id}-name-problem`} className="text-sm text-destructive">
                {problems.name}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-description`}>Description (optional)</Label>
            <Textarea
              id={`${id}-description`}
              value={description}
              maxLength={ROLE_DESCRIPTION_MAX_LENGTH}
              rows={2}
              placeholder="What people with this role do"
              aria-invalid={problems.description ? true : undefined}
              onChange={(e) => setDescription(e.target.value)}
            />
            {problems.description && (
              <p className="text-sm text-destructive">{problems.description}</p>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="font-heading text-lg font-semibold">Permissions</h2>
          <p className="text-sm text-muted-foreground">
            {chosen.size} chosen. You can give only permissions you hold yourself.
          </p>
          {problems.permissions && (
            <p className="text-sm text-destructive">{problems.permissions}</p>
          )}
        </div>
        {groups.map((group) => {
          const keys = group.resources.flatMap(({ resource, actions }) =>
            actions.map((action) => `${group.module}.${resource}.${action}`),
          );
          return (
            <fieldset key={group.module} className="overflow-hidden rounded-xl border bg-card">
              <legend className="sr-only">{group.moduleName}</legend>
              <div className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2">
                <span aria-hidden className="mr-auto text-sm font-medium">
                  {group.moduleName}
                </span>
                <span className="flex shrink-0 gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      change((next) => {
                        for (const key of keys)
                          if (holds.has(key) && !next.has(key)) next.set(key, "all");
                      })
                    }
                  >
                    Choose all<span className="sr-only"> of {group.moduleName}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      change((next) => {
                        for (const key of keys) next.delete(key);
                      })
                    }
                  >
                    Clear<span className="sr-only"> {group.moduleName}</span>
                  </Button>
                </span>
              </div>
              <ul className="flex flex-col divide-y text-sm">
                {group.resources.map(({ resource, actions }) => {
                  const label = resourceLabel(resource);
                  const ownKeys = actions
                    .map((action) => `${group.module}.${resource}.${action}`)
                    .filter((key) => OWN_SCOPE_PERMISSIONS.has(key));
                  const ownChosen = ownKeys.filter((key) => chosen.has(key));
                  const onlyOwn =
                    ownChosen.length > 0 && ownChosen.every((k) => chosen.get(k) === "own");
                  return (
                    <li
                      key={resource}
                      className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5"
                    >
                      <span className="w-full shrink-0 text-muted-foreground sm:w-40">{label}</span>
                      {actions.map((action) => {
                        const key = `${group.module}.${resource}.${action}`;
                        const on = chosen.has(key);
                        return (
                          <label key={key} className="flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={on}
                              disabled={!on && !holds.has(key)}
                              aria-label={`${label}: ${ACTION_LABEL[action] ?? action}`}
                              onChange={(e) => toggle(key, e.target.checked)}
                            />
                            {ACTION_LABEL[action] ?? action}
                          </label>
                        );
                      })}
                      {ownKeys.length > 0 && (
                        <label className="flex items-center gap-1.5 text-muted-foreground">
                          <input
                            type="checkbox"
                            checked={onlyOwn}
                            disabled={ownChosen.length === 0}
                            aria-label={`${label}: only their own`}
                            onChange={(e) =>
                              change((next) => {
                                for (const key of ownChosen)
                                  next.set(key, e.target.checked ? "own" : "all");
                              })
                            }
                          />
                          Only their own
                        </label>
                      )}
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          );
        })}
      </div>

      {problems.form && (
        <p role="alert" className="text-sm text-destructive">
          {problems.form}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : roleId ? "Save changes" : "Add role"}
        </Button>
        <Button asChild variant="outline">
          <Link href="/settings/roles">Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
