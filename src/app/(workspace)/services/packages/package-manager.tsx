"use client";

import { X } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { ActionResult } from "@/lib/http/action-result";
import { formatMoney } from "@/modules/core";
import { PACKAGE_MAX_SERVICES, separatePrice, type Package } from "@/modules/salon";

import { createPackageAction, deletePackageAction, updatePackageAction } from "./actions";

interface Form {
  name: string;
  description: string;
  price: string;
  /** "": the business default. */
  tax: "" | "included" | "added";
  isActive: boolean;
  items: { serviceId: string; qty: string }[];
}

const BLANK: Form = {
  name: "",
  description: "",
  price: "",
  tax: "",
  isActive: true,
  items: [],
};

function problemsOf(result: Extract<ActionResult, { ok: false }>): string {
  const issues = result.error.issues ?? [];
  return issues.length > 0 ? issues.map((i) => i.message).join(" ") : result.error.message;
}

/** Packages with an add / edit form (Task 11.1). */
export function PackageManager({
  packages,
  services,
  currency,
  canCreate,
  canEdit,
  canDelete,
}: {
  packages: Package[];
  services: { id: string; name: string; price: number }[];
  currency: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const [editing, setEditing] = useState<Package | null>(null);
  const [form, setForm] = useState<Form>(BLANK);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const serviceOf = new Map(services.map((s) => [s.id, s]));
  const priceOf = new Map(services.map((s) => [s.id, s.price]));
  const money = (n: number) => formatMoney(n, currency);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  const reset = () => {
    setEditing(null);
    setProblem(null);
    setForm(BLANK);
  };
  const edit = (p: Package) => {
    setEditing(p);
    setProblem(null);
    setForm({
      name: p.name,
      description: p.description ?? "",
      price: String(p.price),
      tax: p.priceIncludesTax === null ? "" : p.priceIncludesTax ? "included" : "added",
      isActive: p.isActive,
      items: p.items.map((i) => ({ serviceId: i.serviceId, qty: String(i.qty) })),
    });
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    const values = {
      name: form.name,
      description: form.description,
      price: form.price,
      priceIncludesTax: form.tax === "" ? null : form.tax === "included",
      isActive: form.isActive,
      items: form.items,
    };
    startTransition(async () => {
      const result = editing
        ? await updatePackageAction(editing.id, values)
        : await createPackageAction(values);
      if (!result.ok) {
        setProblem(problemsOf(result));
        return;
      }
      toast.success(editing ? "Saved." : "Added.");
      reset();
    });
  };
  const remove = async (p: Package) => {
    const result = await deletePackageAction(p.id);
    if (result.ok) {
      toast.success(`${p.name} removed.`);
      if (editing?.id === p.id) reset();
    } else toast.error(result.error.message);
  };

  const chosen = new Set(form.items.map((i) => i.serviceId));
  const formSeparate = separatePrice(
    form.items.map((i) => ({ serviceId: i.serviceId, qty: Number(i.qty) || 0 })),
    priceOf,
  );

  return (
    <div className="flex flex-col gap-6">
      {(editing ? canEdit : canCreate) && (
        <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">
            {editing ? `Edit ${editing.name}` : "Add a package"}
          </h2>
          <div className="flex flex-wrap gap-3">
            <div className="flex min-w-56 flex-1 flex-col gap-1">
              <Label htmlFor="package-name">Name</Label>
              <Input
                id="package-name"
                required
                maxLength={60}
                placeholder="Bridal glow"
                value={form.name}
                onChange={(e) => set({ name: e.target.value })}
              />
            </div>
            <div className="flex w-32 flex-col gap-1">
              <Label htmlFor="package-price">Price</Label>
              <Input
                id="package-price"
                required
                inputMode="decimal"
                value={form.price}
                onChange={(e) => set({ price: e.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="package-tax">Tax</Label>
              <NativeSelect
                id="package-tax"

                value={form.tax}
                onChange={(e) => set({ tax: e.target.value as Form["tax"] })}
              >
                <NativeSelectOption value="">As the business default</NativeSelectOption>
                <NativeSelectOption value="included">Included in the price</NativeSelectOption>
                <NativeSelectOption value="added">Added to the price</NativeSelectOption>
              </NativeSelect>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="package-description">Description (optional)</Label>
            <Input
              id="package-description"
              maxLength={1000}
              value={form.description}
              onChange={(e) => set({ description: e.target.value })}
            />
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium">Services in it</legend>
            {form.items.length > 0 && (
              <ul className="flex flex-col divide-y rounded-md border">
                {form.items.map((item) => {
                  const service = serviceOf.get(item.serviceId);
                  const name = service?.name ?? "A removed service";
                  return (
                    <li key={item.serviceId} className="flex items-center gap-2 px-3 py-2 text-sm">
                      <span className={`flex-1 ${service ? "" : "text-destructive"}`}>{name}</span>
                      {service && (
                        <span className="text-muted-foreground tabular-nums">
                          {money(service.price)}
                        </span>
                      )}
                      <span aria-hidden>×</span>
                      <Input
                        aria-label={`${name}: how many times`}
                        type="number"
                        min={1}
                        max={PACKAGE_MAX_SERVICES}
                        value={item.qty}
                        onChange={(e) =>
                          set({
                            items: form.items.map((i) =>
                              i.serviceId === item.serviceId ? { ...i, qty: e.target.value } : i,
                            ),
                          })
                        }
                        className="h-8 w-16"
                      />
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Take out ${name}`}
                        onClick={() =>
                          set({ items: form.items.filter((i) => i.serviceId !== item.serviceId) })
                        }
                      >
                        <X aria-hidden />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            <NativeSelect
              aria-label="Add a service"
              className="max-w-sm"
              value=""
              onChange={(e) => {
                if (e.target.value) {
                  set({ items: [...form.items, { serviceId: e.target.value, qty: "1" }] });
                }
              }}
            >
              <NativeSelectOption value="">
                {services.length === 0 ? "No services in the catalogue yet" : "Add a service…"}
              </NativeSelectOption>
              {services
                .filter((s) => !chosen.has(s.id))
                .map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.name} ({money(s.price)})
                  </NativeSelectOption>
                ))}
            </NativeSelect>
            {form.items.length > 0 && formSeparate !== null && (
              <p className="text-sm text-muted-foreground">
                Bought separately: {money(formSeparate)}
              </p>
            )}
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={form.isActive}
              onChange={(e) => set({ isActive: e.target.checked })}
            />
            On sale (untick to hide it from the billing screen)
          </label>
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : editing ? "Save" : "Add package"}
            </Button>
            {editing && (
              <Button type="button" variant="ghost" onClick={reset}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}

      {packages.length === 0 ? (
        <EmptyState>No packages yet.</EmptyState>
      ) : (
        <ul aria-label="Packages" className="flex flex-col divide-y rounded-xl border bg-card">
          {packages.map((p) => {
            const separate = separatePrice(p.items, priceOf);
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">
                    {p.name}
                    {!p.isActive && (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        (not on sale)
                      </span>
                    )}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {p.items
                      .map((i) => {
                        const name = serviceOf.get(i.serviceId)?.name ?? "a removed service";
                        return i.qty > 1 ? `${i.qty} × ${name}` : name;
                      })
                      .join(", ")}
                  </span>
                  {separate === null && (
                    <span className="text-sm text-destructive">
                      Can&apos;t be sold: a service in it was removed. Edit the package to replace
                      it.
                    </span>
                  )}
                </div>
                <span className="text-right text-sm font-medium tabular-nums">
                  {money(p.price)}
                  {separate !== null && separate > p.price && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      saves {money(Math.round((separate - p.price) * 100) / 100)}
                    </span>
                  )}
                </span>
                {canEdit && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Edit ${p.name}`}
                    onClick={() => edit(p)}
                  >
                    Edit
                  </Button>
                )}
                {canDelete && (
                  <ConfirmDialog
                    trigger={
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        aria-label={`Remove ${p.name}`}
                      >
                        Remove
                      </Button>
                    }
                    title={`Remove the package ${p.name}?`}
                    description="Bills it was sold on don't change."
                    confirmLabel="Remove"
                    onConfirm={() => remove(p)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
