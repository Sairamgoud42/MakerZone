"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormField } from "@/components/forms/form-field";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/http";

import {
  createCategoryAction,
  deleteCategoryAction,
  moveCategoryAction,
  renameCategoryAction,
} from "../actions";

export interface CategoryRow {
  id: string;
  name: string;
  serviceCount: number;
}

function AddCategory() {
  const [pending, startTransition] = useTransition();
  const form = useForm<{ name: string }>({ defaultValues: { name: "" } });
  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await createCategoryAction(values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      form.reset();
      toast.success(`${values.name.trim()} added.`);
    }),
  );
  return (
    <form onSubmit={onSubmit} noValidate className="flex items-end gap-2">
      <div className="flex-1">
        <FormField
          label="New category"
          placeholder="Hair, Skin, Consultations…"
          error={form.formState.errors.name?.message ?? form.formState.errors.root?.server?.message}
          {...form.register("name")}
        />
      </div>
      <Button type="submit" disabled={pending} className="mb-0.5">
        Add
      </Button>
    </form>
  );
}

function Row({
  category,
  first,
  last,
  canEdit,
  canDelete,
}: {
  category: CategoryRow;
  first: boolean;
  last: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const form = useForm<{ name: string }>({ defaultValues: { name: category.name } });

  const run = (action: () => Promise<ActionResult>, success?: string) =>
    startTransition(async () => {
      const result = await action();
      if (!result.ok) toast.error(result.error.message);
      else if (success) toast.success(success);
    });

  const onRename = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await renameCategoryAction(category.id, values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      setEditing(false);
    }),
  );

  if (editing) {
    return (
      <li className="px-4 py-3">
        <form onSubmit={onRename} noValidate className="flex items-end gap-2">
          <div className="flex-1">
            <FormField
              label="Name"
              autoFocus
              error={
                form.formState.errors.name?.message ?? form.formState.errors.root?.server?.message
              }
              {...form.register("name")}
            />
          </div>
          <Button type="submit" size="sm" disabled={pending} className="mb-0.5">
            Save
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="mb-0.5"
            onClick={() => {
              form.reset();
              setEditing(false);
            }}
          >
            Cancel
          </Button>
        </form>
      </li>
    );
  }

  return (
    <li className="flex flex-wrap items-center gap-2 px-4 py-3">
      <span className="flex-1 font-medium">
        {category.name}
        <span className="ml-2 text-sm font-normal text-muted-foreground">
          {category.serviceCount} {category.serviceCount === 1 ? "service" : "services"}
        </span>
      </span>
      {canEdit && (
        <>
          <Button
            size="sm"
            variant="ghost"
            disabled={pending || first}
            aria-label={`Move ${category.name} up`}
            onClick={() => run(() => moveCategoryAction(category.id, "up"))}
          >
            ↑
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={pending || last}
            aria-label={`Move ${category.name} down`}
            onClick={() => run(() => moveCategoryAction(category.id, "down"))}
          >
            ↓
          </Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => setEditing(true)}>
            Rename
          </Button>
        </>
      )}
      {canDelete && (
        <ConfirmDialog
          trigger={
            <Button size="sm" variant="outline" disabled={pending}>
              Delete
            </Button>
          }
          title={`Delete the category ${category.name}?`}
          description={
            category.serviceCount > 0
              ? `Its ${category.serviceCount} ${category.serviceCount === 1 ? "service moves" : "services move"} to "Other services".`
              : "It has no services."
          }
          confirmLabel="Delete"
          onConfirm={() =>
            run(() => deleteCategoryAction(category.id), `${category.name} deleted.`)
          }
        />
      )}
    </li>
  );
}

export function CategoryList({
  categories,
  canCreate,
  canEdit,
  canDelete,
}: {
  categories: CategoryRow[];
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      {categories.length === 0 ? (
        <EmptyState>
          No categories yet. Categories group your services on the booking page and at billing.
        </EmptyState>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {categories.map((c, i) => (
            <Row
              key={c.id}
              category={c}
              first={i === 0}
              last={i === categories.length - 1}
              canEdit={canEdit}
              canDelete={canDelete}
            />
          ))}
        </ul>
      )}
      {canCreate && <AddCategory />}
    </div>
  );
}
