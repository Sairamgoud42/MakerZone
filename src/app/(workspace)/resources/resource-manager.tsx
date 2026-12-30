"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import type { ActionResult } from "@/lib/http/action-result";
import {
  RESOURCE_TYPES,
  RESOURCE_TYPE_LABEL,
  type Resource,
  type ResourceType,
} from "@/modules/appointments";

import { createResourceAction, deleteResourceAction, updateResourceAction } from "./actions";

interface Form {
  branchId: string;
  name: string;
  type: ResourceType;
  isActive: boolean;
  serviceIds: string[];
}

function problemsOf(result: Extract<ActionResult, { ok: false }>): string {
  const issues = result.error.issues ?? [];
  return issues.length > 0 ? issues.map((i) => i.message).join(" ") : result.error.message;
}

/** Rooms and equipment with an add / edit form (Task 7.3). */
export function ResourceManager({
  resources,
  branches,
  services,
  canManage,
}: {
  resources: Resource[];
  /** inScope: the caller works there (all branches, or one of theirs). */
  branches: { id: string; name: string; isActive: boolean; inScope: boolean }[];
  services: { id: string; name: string }[];
  canManage: boolean;
}) {
  const addable = branches.filter((b) => b.isActive && b.inScope);
  const blank = (): Form => ({
    branchId: addable[0]?.id ?? "",
    name: "",
    type: "room",
    isActive: true,
    serviceIds: [],
  });
  const [editing, setEditing] = useState<Resource | null>(null);
  const [form, setForm] = useState<Form>(blank);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const serviceName = new Map(services.map((s) => [s.id, s.name]));
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const toggleService = (id: string, on: boolean) =>
    setForm((f) => ({
      ...f,
      serviceIds: on ? [...f.serviceIds, id] : f.serviceIds.filter((s) => s !== id),
    }));

  const reset = () => {
    setEditing(null);
    setProblem(null);
    setForm(blank());
  };
  const edit = (r: Resource) => {
    setEditing(r);
    setProblem(null);
    setForm({
      branchId: r.branchId,
      name: r.name,
      type: r.type,
      isActive: r.isActive,
      serviceIds: r.serviceIds,
    });
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    // Services the caller can't see (no core.service.view) stay as they are.
    const hidden = editing ? editing.serviceIds.filter((id) => !serviceName.has(id)) : [];
    const values = {
      name: form.name,
      type: form.type,
      isActive: form.isActive,
      serviceIds: [...form.serviceIds.filter((id) => serviceName.has(id)), ...hidden],
    };
    startTransition(async () => {
      const result = editing
        ? await updateResourceAction(editing.id, values)
        : await createResourceAction({ ...values, branchId: form.branchId });
      if (!result.ok) {
        setProblem(problemsOf(result));
        return;
      }
      toast.success(editing ? "Saved." : "Added.");
      reset();
    });
  };
  const remove = (r: Resource) =>
    startTransition(async () => {
      const result = await deleteResourceAction(r.id);
      if (result.ok) {
        toast.success(`${r.name} removed.`);
        if (editing?.id === r.id) reset();
      } else toast.error(result.error.message);
    });

  const showBranch = branches.length > 1;
  const canAddAny = addable.length > 0;

  return (
    <div className="flex flex-col gap-6">
      {canManage && (editing || canAddAny) && (
        <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">
            {editing ? `Edit ${editing.name}` : "Add a room or equipment"}
          </h2>
          <div className="flex flex-wrap gap-3">
            <div className="flex min-w-56 flex-1 flex-col gap-1">
              <Label htmlFor="resource-name">Name</Label>
              <Input
                id="resource-name"
                required
                maxLength={100}
                placeholder="Room 1"
                value={form.name}
                onChange={(e) => set({ name: e.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="resource-type">Type</Label>
              <NativeSelect
                id="resource-type"

                value={form.type}
                onChange={(e) => set({ type: e.target.value as ResourceType })}
              >
                {RESOURCE_TYPES.map((t) => (
                  <NativeSelectOption key={t} value={t}>
                    {RESOURCE_TYPE_LABEL[t]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            {showBranch && (
              <div className="flex flex-col gap-1">
                <Label htmlFor="resource-branch">Branch</Label>
                {editing ? (
                  <p id="resource-branch" className="flex h-9 items-center text-sm">
                    {branchName.get(editing.branchId) ?? "A branch"}
                  </p>
                ) : (
                  <NativeSelect
                    id="resource-branch"

                    value={form.branchId}
                    onChange={(e) => set({ branchId: e.target.value })}
                  >
                    {addable.map((b) => (
                      <NativeSelectOption key={b.id} value={b.id}>
                        {b.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                )}
              </div>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={form.isActive}
              onChange={(e) => set({ isActive: e.target.checked })}
            />
            In use (untick while it&apos;s out of order: its services can&apos;t be booked on it)
          </label>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">Services that need it</legend>
            {services.length === 0 ? (
              <p className="text-sm text-muted-foreground">No services yet.</p>
            ) : (
              <div className="grid max-h-60 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2 lg:grid-cols-3">
                {services.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={form.serviceIds.includes(s.id)}
                      onChange={(e) => toggleService(s.id, e.target.checked)}
                    />
                    {s.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : editing ? "Save" : "Add"}
            </Button>
            {editing && (
              <Button type="button" variant="ghost" onClick={reset}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}

      {resources.length === 0 ? (
        <EmptyState>
          No rooms or equipment yet. Without any, bookings need only a free staff member.
        </EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Name</TableHead>
              <TableHead scope="col">Type</TableHead>
              {showBranch && <TableHead scope="col">Branch</TableHead>}
              <TableHead scope="col">Services</TableHead>
              {canManage && (
                <TableHead scope="col">
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {resources.map((r) => {
              const names = r.serviceIds
                .map((id) => serviceName.get(id))
                .filter((n) => n !== undefined)
                .sort();
              const canEdit = canManage && branches.some((b) => b.id === r.branchId && b.inScope);
              return (
                <TableRow key={r.id} className={r.isActive ? "" : "text-muted-foreground"}>
                  <TableCell className="font-medium">
                    {r.name}
                    {!r.isActive && <span className="ml-2 text-xs font-normal">(not in use)</span>}
                  </TableCell>
                  <TableCell>{RESOURCE_TYPE_LABEL[r.type]}</TableCell>
                  {showBranch && <TableCell>{branchName.get(r.branchId) ?? "A branch"}</TableCell>}
                  <TableCell>
                    {names.length > 0
                      ? names.join(", ")
                      : r.serviceIds.length > 0
                        ? "Some"
                        : "None"}
                  </TableCell>
                  {canManage && (
                    <TableCell className="text-right whitespace-nowrap">
                      {canEdit && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => edit(r)}>
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            aria-label={`Remove ${r.name}`}
                            onClick={() => remove(r)}
                          >
                            Remove
                          </Button>
                        </>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
