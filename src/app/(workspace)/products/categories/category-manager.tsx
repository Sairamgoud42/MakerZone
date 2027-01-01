"use client";

import { ArrowDown, ArrowUp, Pencil, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";

import {
  createProductCategoryAction,
  deleteProductCategoryAction,
  updateProductCategoryAction,
} from "../actions";

export interface CategoryRow {
  id: string;
  name: string;
  parentId: string | null;
  sort: number;
  productCount: number;
}

function AddCategory({ parents }: { parents: CategoryRow[] }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<{ name: string; parentId: string }>({
    defaultValues: { name: "", parentId: "" },
  });
  const { errors } = form.formState;
  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await createProductCategoryAction({
        name: values.name,
        parentId: values.parentId || null,
      });
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      form.reset({ name: "", parentId: values.parentId });
      toast.success(`${values.name.trim()} added.`);
    }),
  );
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]"
    >
      <FormField
        label="New category"
        placeholder="Hair care, Skin care…"
        error={errors.name?.message ?? errors.root?.server?.message}
        {...form.register("name")}
      />
      <SelectField
        label="Inside"
        options={[
          { value: "", label: "Nothing: a top-level category" },
          ...parents.map((p) => ({ value: p.id, label: `${p.name} (as a subcategory)` })),
        ]}
        error={errors.parentId?.message}
        {...form.register("parentId")}
      />
      <Button type="submit" disabled={pending} className="mb-0.5">
        Add
      </Button>
    </form>
  );
}

function Rename({ category, onDone }: { category: CategoryRow; onDone: () => void }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<{ name: string }>({ defaultValues: { name: category.name } });
  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await updateProductCategoryAction(category.id, values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success("Category renamed.");
      onDone();
    }),
  );
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-1 items-start gap-2">
      <div className="flex-1">
        <FormField
          label="Name"
          autoFocus
          error={form.formState.errors.name?.message ?? form.formState.errors.root?.server?.message}
          {...form.register("name")}
        />
      </div>
      <div className="mt-6 flex gap-1">
        <Button type="submit" size="sm" disabled={pending}>
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Row({
  category,
  siblings,
  canEdit,
  canDelete,
  subcategories,
}: {
  category: CategoryRow;
  siblings: CategoryRow[];
  canEdit: boolean;
  canDelete: boolean;
  subcategories: number;
}) {
  const [renaming, setRenaming] = useState(false);
  const [pending, startTransition] = useTransition();
  const index = siblings.findIndex((s) => s.id === category.id);

  /** Swaps places with its neighbour (renumbering the siblings in the new order). */
  const move = (direction: -1 | 1) =>
    startTransition(async () => {
      const order = siblings.map((s) => s.id);
      const other = index + direction;
      [order[index], order[other]] = [order[other], order[index]];
      for (const [sort, id] of order.entries()) {
        if (siblings.find((s) => s.id === id)?.sort === sort) continue;
        const result = await updateProductCategoryAction(id, { sort });
        if (!result.ok) {
          toast.error(result.error.message);
          return;
        }
      }
    });

  if (renaming) {
    return (
      <li className={`flex px-4 py-3 ${category.parentId ? "pl-10" : ""}`}>
        <Rename category={category} onDone={() => setRenaming(false)} />
      </li>
    );
  }
  const count = `${category.productCount} ${category.productCount === 1 ? "product" : "products"}`;
  return (
    <li
      className={`flex flex-wrap items-center gap-2 px-4 py-2 ${category.parentId ? "pl-10" : ""}`}
    >
      <span className={`min-w-0 flex-1 ${category.parentId ? "" : "font-medium"}`}>
        {category.name}
        <span className="ml-2 text-sm font-normal text-muted-foreground">{count}</span>
      </span>
      {canEdit && (
        <>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Move ${category.name} up`}
            disabled={pending || index === 0}
            onClick={() => move(-1)}
          >
            <ArrowUp aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Move ${category.name} down`}
            disabled={pending || index === siblings.length - 1}
            onClick={() => move(1)}
          >
            <ArrowDown aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Rename ${category.name}`}
            onClick={() => setRenaming(true)}
          >
            <Pencil aria-hidden />
          </Button>
        </>
      )}
      {canDelete && (
        <ConfirmDialog
          title={`Remove ${category.name}?`}
          description={
            subcategories > 0
              ? `Its ${subcategories} ${subcategories === 1 ? "subcategory goes" : "subcategories go"} too. Their products stay in the catalogue, without a category.`
              : "Its products stay in the catalogue, without a category."
          }
          confirmLabel="Remove"
          onConfirm={async () => {
            const result = await deleteProductCategoryAction(category.id);
            if (!result.ok) toast.error(result.error.message);
            else toast.success(`${category.name} removed.`);
          }}
          trigger={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove ${category.name}`}
            >
              <Trash2 aria-hidden />
            </Button>
          }
        />
      )}
    </li>
  );
}

/** Categories with their subcategories under them, each in display order. */
export function CategoryManager({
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
  const tops = categories.filter((c) => c.parentId === null);
  const childrenOf = (id: string) => categories.filter((c) => c.parentId === id);
  return (
    <div className="flex flex-col gap-4">
      {canCreate && <AddCategory parents={tops} />}
      {categories.length === 0 ? (
        <EmptyState>
          {canCreate
            ? "No categories yet. Add one, e.g. Hair care, with Shampoo and Conditioner inside it."
            : "No categories yet."}
        </EmptyState>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {tops.flatMap((top) => [
            <Row
              key={top.id}
              category={top}
              siblings={tops}
              canEdit={canEdit}
              canDelete={canDelete}
              subcategories={childrenOf(top.id).length}
            />,
            ...childrenOf(top.id).map((child, _, list) => (
              <Row
                key={child.id}
                category={child}
                siblings={list}
                canEdit={canEdit}
                canDelete={canDelete}
                subcategories={0}
              />
            )),
          ])}
        </ul>
      )}
    </div>
  );
}
