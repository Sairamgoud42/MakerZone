"use client";

import { Pencil, Star, Trash2, Warehouse as WarehouseIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { applyActionError } from "@/components/forms/apply-action-error";
import { FormField } from "@/components/forms/form-field";
import { SelectField } from "@/components/forms/select-field";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import {
  createWarehouseAction,
  deleteWarehouseAction,
  updateInventorySettingsAction,
  updateWarehouseAction,
} from "./actions";

export interface WarehouseRow {
  id: string;
  branchId: string;
  name: string;
  code: string;
  isDefault: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface BranchGroup {
  id: string;
  name: string;
  warehouses: WarehouseRow[];
}

type AddValues = { branchId: string; name: string; code: string; isDefault: boolean };

function AddWarehouse({ branches }: { branches: { id: string; name: string }[] }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<AddValues>({
    defaultValues: { branchId: branches[0]?.id ?? "", name: "", code: "", isDefault: false },
  });
  const { errors } = form.formState;
  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await createWarehouseAction({
        branchId: values.branchId,
        name: values.name,
        code: values.code,
        isDefault: values.isDefault,
      });
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      form.reset({ branchId: values.branchId, name: "", code: "", isDefault: false });
      toast.success(`${values.name.trim()} added.`);
    }),
  );
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-3 rounded-xl border bg-card p-4"
    >
      <h2 className="text-sm font-medium">Add a warehouse</h2>
      <div className="grid items-start gap-3 sm:grid-cols-3">
        {branches.length > 1 && (
          <SelectField
            label="Branch"
            options={branches.map((b) => ({ value: b.id, label: b.name }))}
            error={errors.branchId?.message}
            {...form.register("branchId")}
          />
        )}
        <FormField
          label="Name"
          placeholder="Main store, Godown…"
          error={errors.name?.message ?? errors.root?.server?.message}
          {...form.register("name")}
        />
        <FormField
          label="Code"
          placeholder="Optional: WH-1, WH-2… if blank"
          error={errors.code?.message}
          {...form.register("code")}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            {...form.register("isDefault")}
          />
          The branch&apos;s default warehouse (its first one always is)
        </label>
        <Button type="submit" disabled={pending}>
          Add warehouse
        </Button>
      </div>
    </form>
  );
}

function EditWarehouse({ warehouse, onDone }: { warehouse: WarehouseRow; onDone: () => void }) {
  const [pending, startTransition] = useTransition();
  const form = useForm<{ name: string; code: string }>({
    defaultValues: { name: warehouse.name, code: warehouse.code },
  });
  const { errors } = form.formState;
  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await updateWarehouseAction(warehouse.id, values);
      if (!result.ok) {
        applyActionError(form, result.error);
        return;
      }
      toast.success("Warehouse saved.");
      onDone();
    }),
  );
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="grid flex-1 items-start gap-2 sm:grid-cols-[1fr_10rem_auto]"
    >
      <FormField
        label="Name"
        autoFocus
        error={errors.name?.message ?? errors.root?.server?.message}
        {...form.register("name")}
      />
      <FormField label="Code" error={errors.code?.message} {...form.register("code")} />
      <div className="flex gap-1 sm:mt-6">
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

function Row({ warehouse }: { warehouse: WarehouseRow }) {
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  if (editing) {
    return (
      <li className="flex px-4 py-3">
        <EditWarehouse warehouse={warehouse} onDone={() => setEditing(false)} />
      </li>
    );
  }
  const makeDefault = () =>
    startTransition(async () => {
      const result = await updateWarehouseAction(warehouse.id, { isDefault: true });
      if (!result.ok) toast.error(result.error.message);
      else toast.success(`${warehouse.name} is now the branch's default.`);
    });
  return (
    <li className="flex flex-wrap items-center gap-2 px-4 py-2">
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <span className="font-medium">{warehouse.name}</span>
        <Badge variant="outline" className="font-mono">
          {warehouse.code}
        </Badge>
        {warehouse.isDefault && <Badge variant="secondary">Default</Badge>}
      </span>
      {warehouse.canEdit && (
        <>
          {!warehouse.isDefault && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={makeDefault}
            >
              <Star aria-hidden />
              Make default
            </Button>
          )}
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Edit ${warehouse.name}`}
            onClick={() => setEditing(true)}
          >
            <Pencil aria-hidden />
          </Button>
        </>
      )}
      {warehouse.canDelete && (
        <ConfirmDialog
          title={`Remove ${warehouse.name}?`}
          description="Only an empty warehouse can be removed. Its stock history stays in the ledger."
          confirmLabel="Remove"
          onConfirm={async () => {
            const result = await deleteWarehouseAction(warehouse.id);
            if (!result.ok) toast.error(result.error.message);
            else toast.success(`${warehouse.name} removed.`);
          }}
          trigger={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove ${warehouse.name}`}
            >
              <Trash2 aria-hidden />
            </Button>
          }
        />
      )}
    </li>
  );
}

/** The negative-stock rule (FR-INV-13). */
export function StockRules({
  allowNegativeStock,
  canEdit,
}: {
  allowNegativeStock: boolean;
  canEdit: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const change = (checked: boolean) =>
    startTransition(async () => {
      const result = await updateInventorySettingsAction({ allowNegativeStock: checked });
      if (!result.ok) toast.error(result.error.message);
      else
        toast.success(checked ? "Stock may now go below zero." : "Stock can't go below zero now.");
    });
  return (
    <section className="flex flex-col gap-2 rounded-xl border bg-card p-4">
      <h2 className="text-sm font-medium">Stock rules</h2>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-primary"
          checked={allowNegativeStock}
          disabled={!canEdit || pending}
          onChange={(e) => change(e.target.checked)}
        />
        <span>
          Allow negative stock
          <span className="block text-muted-foreground">
            Sell or issue items before their goods receipt is entered. Off: nothing goes out that
            isn&apos;t in stock.
          </span>
        </span>
      </label>
    </section>
  );
}

/** Warehouses by branch; adding, renaming, the default and removing. */
export function WarehouseManager({
  groups,
  addBranches,
}: {
  groups: BranchGroup[];
  /** Branches where they may add a warehouse. */
  addBranches: { id: string; name: string }[];
}) {
  const shown = groups.filter((g) => g.warehouses.length > 0);
  return (
    <div className="flex flex-col gap-4">
      {addBranches.length > 0 && <AddWarehouse branches={addBranches} />}
      {shown.length === 0 ? (
        <EmptyState icon={WarehouseIcon}>
          {addBranches.length > 0
            ? "No warehouses yet. Add one for each place you keep stock: the shop floor, a store room, a godown."
            : "No warehouses yet."}
        </EmptyState>
      ) : (
        shown.map((group) => (
          <section key={group.id} className="flex flex-col gap-2">
            <h2 className="text-sm font-medium text-muted-foreground">{group.name}</h2>
            <ul className="flex flex-col divide-y rounded-xl border bg-card">
              {group.warehouses.map((w) => (
                <Row key={w.id} warehouse={w} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
