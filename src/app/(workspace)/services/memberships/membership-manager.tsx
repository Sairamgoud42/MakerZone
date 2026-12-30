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
import { describeMembership, type Membership, type MembershipKind } from "@/modules/salon";

import { createMembershipAction, deleteMembershipAction, updateMembershipAction } from "./actions";

interface Form {
  kind: MembershipKind;
  name: string;
  description: string;
  price: string;
  credit: string;
  validityDays: string;
  taxRateId: string;
  /** "": the business default. */
  tax: "" | "included" | "added";
  sacCode: string;
  isActive: boolean;
  services: { serviceId: string; sessions: string }[];
}

const BLANK: Form = {
  kind: "sessions",
  name: "",
  description: "",
  price: "",
  credit: "",
  validityDays: "365",
  taxRateId: "",
  tax: "",
  sacCode: "",
  isActive: true,
  services: [],
};

function problemsOf(result: Extract<ActionResult, { ok: false }>): string {
  const issues = result.error.issues ?? [];
  return issues.length > 0 ? issues.map((i) => i.message).join(" ") : result.error.message;
}

/** What the form sends: only the fields its kind has. */
function valuesOf(form: Form) {
  const { name, description, price, validityDays, isActive } = form;
  const shared = { name, description, price, validityDays, isActive };
  return form.kind === "value"
    ? { ...shared, credit: form.credit }
    : {
        ...shared,
        taxRateId: form.taxRateId,
        priceIncludesTax: form.tax === "" ? null : form.tax === "included",
        sacCode: form.sacCode,
        services: form.services,
      };
}

/** Memberships with an add / edit form (Task 11.2). */
export function MembershipManager({
  memberships,
  services,
  taxRates,
  currency,
  canCreate,
  canEdit,
  canDelete,
}: {
  memberships: Membership[];
  services: { id: string; name: string; price: number }[];
  taxRates: { id: string; label: string }[];
  currency: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const [editing, setEditing] = useState<Membership | null>(null);
  const [form, setForm] = useState<Form>(BLANK);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const serviceOf = new Map(services.map((s) => [s.id, s]));
  const nameOf = (id: string) => serviceOf.get(id)?.name ?? "a removed service";
  const money = (n: number) => formatMoney(n, currency);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  const reset = () => {
    setEditing(null);
    setProblem(null);
    setForm(BLANK);
  };
  const edit = (m: Membership) => {
    setEditing(m);
    setProblem(null);
    setForm({
      kind: m.kind,
      name: m.name,
      description: m.description ?? "",
      price: String(m.price),
      credit: m.credit === null ? "" : String(m.credit),
      validityDays: String(m.validityDays),
      taxRateId: m.taxRateId ?? "",
      tax: m.priceIncludesTax === null ? "" : m.priceIncludesTax ? "included" : "added",
      sacCode: m.sacCode ?? "",
      isActive: m.isActive,
      services: m.services.map((s) => ({ serviceId: s.serviceId, sessions: String(s.sessions) })),
    });
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    startTransition(async () => {
      const result = editing
        ? await updateMembershipAction(editing.id, valuesOf(form))
        : await createMembershipAction({ kind: form.kind, ...valuesOf(form) });
      if (!result.ok) {
        setProblem(problemsOf(result));
        return;
      }
      toast.success(editing ? "Saved." : "Added.");
      reset();
    });
  };
  const remove = async (m: Membership) => {
    const result = await deleteMembershipAction(m.id);
    if (result.ok) {
      toast.success(`${m.name} removed.`);
      if (editing?.id === m.id) reset();
    } else toast.error(result.error.message);
  };

  const chosen = new Set(form.services.map((s) => s.serviceId));
  const setSessions = (serviceId: string, sessions: string) =>
    set({
      services: form.services.map((s) => (s.serviceId === serviceId ? { ...s, sessions } : s)),
    });

  return (
    <div className="flex flex-col gap-6">
      {(editing ? canEdit : canCreate) && (
        <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">
            {editing ? `Edit ${editing.name}` : "Add a membership"}
          </h2>
          {!editing && (
            <fieldset className="flex flex-wrap gap-4 text-sm">
              <legend className="mb-1 font-medium">The customer pays for</legend>
              {(
                [
                  ["sessions", "Sessions of a service"],
                  ["value", "A balance to spend"],
                ] as const
              ).map(([kind, text]) => (
                <label key={kind} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="kind"
                    className="size-4 accent-primary"
                    checked={form.kind === kind}
                    onChange={() => set({ kind })}
                  />
                  {text}
                </label>
              ))}
            </fieldset>
          )}
          <div className="flex flex-wrap gap-3">
            <div className="flex min-w-56 flex-1 flex-col gap-1">
              <Label htmlFor="membership-name">Name</Label>
              <Input
                id="membership-name"
                required
                maxLength={60}
                placeholder={form.kind === "value" ? "Gold card" : "10 facials"}
                value={form.name}
                onChange={(e) => set({ name: e.target.value })}
              />
            </div>
            <div className="flex w-32 flex-col gap-1">
              <Label htmlFor="membership-price">Price</Label>
              <Input
                id="membership-price"
                required
                inputMode="decimal"
                value={form.price}
                onChange={(e) => set({ price: e.target.value })}
              />
            </div>
            {form.kind === "value" && (
              <div className="flex w-36 flex-col gap-1">
                <Label htmlFor="membership-credit">Amount to spend</Label>
                <Input
                  id="membership-credit"
                  required
                  inputMode="decimal"
                  value={form.credit}
                  onChange={(e) => set({ credit: e.target.value })}
                />
              </div>
            )}
            <div className="flex w-32 flex-col gap-1">
              <Label htmlFor="membership-days">Valid for (days)</Label>
              <Input
                id="membership-days"
                required
                type="number"
                min={1}
                max={3650}
                value={form.validityDays}
                onChange={(e) => set({ validityDays: e.target.value })}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="membership-description">Description (optional)</Label>
            <Input
              id="membership-description"
              maxLength={1000}
              value={form.description}
              onChange={(e) => set({ description: e.target.value })}
            />
          </div>

          {form.kind === "value" ? (
            <p className="text-sm text-muted-foreground">
              Sold without GST: the bills it pays for are taxed as usual.
            </p>
          ) : (
            <>
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">Sessions in it</legend>
                {form.services.length > 0 && (
                  <ul className="flex flex-col divide-y rounded-md border">
                    {form.services.map((item) => {
                      const service = serviceOf.get(item.serviceId);
                      const name = service?.name ?? "A removed service";
                      return (
                        <li
                          key={item.serviceId}
                          className="flex items-center gap-2 px-3 py-2 text-sm"
                        >
                          <span className={`flex-1 ${service ? "" : "text-destructive"}`}>
                            {name}
                          </span>
                          {service && (
                            <span className="text-muted-foreground tabular-nums">
                              {money(service.price)}
                            </span>
                          )}
                          <span aria-hidden>×</span>
                          <Input
                            aria-label={`${name}: how many sessions`}
                            type="number"
                            min={1}
                            max={100}
                            value={item.sessions}
                            onChange={(e) => setSessions(item.serviceId, e.target.value)}
                            className="h-8 w-16"
                          />
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Take out ${name}`}
                            onClick={() =>
                              set({
                                services: form.services.filter(
                                  (s) => s.serviceId !== item.serviceId,
                                ),
                              })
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
                      set({
                        services: [...form.services, { serviceId: e.target.value, sessions: "10" }],
                      });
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
              </fieldset>
              <div className="flex flex-wrap gap-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="membership-rate">Tax rate</Label>
                  <NativeSelect
                    id="membership-rate"

                    value={form.taxRateId}
                    onChange={(e) => set({ taxRateId: e.target.value })}
                  >
                    <NativeSelectOption value="">No tax rate</NativeSelectOption>
                    {taxRates.map((r) => (
                      <NativeSelectOption key={r.id} value={r.id}>
                        {r.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="membership-tax">Tax</Label>
                  <NativeSelect
                    id="membership-tax"

                    value={form.tax}
                    onChange={(e) => set({ tax: e.target.value as Form["tax"] })}
                  >
                    <NativeSelectOption value="">As the business default</NativeSelectOption>
                    <NativeSelectOption value="included">Included in the price</NativeSelectOption>
                    <NativeSelectOption value="added">Added to the price</NativeSelectOption>
                  </NativeSelect>
                </div>
                <div className="flex w-32 flex-col gap-1">
                  <Label htmlFor="membership-sac">SAC code</Label>
                  <Input
                    id="membership-sac"
                    inputMode="numeric"
                    maxLength={8}
                    value={form.sacCode}
                    onChange={(e) => set({ sacCode: e.target.value })}
                  />
                </div>
              </div>
              <p className="text-sm text-muted-foreground">
                GST is charged when it is sold; each session used later is billed at zero.
              </p>
            </>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={form.isActive}
              onChange={(e) => set({ isActive: e.target.checked })}
            />
            On sale (untick to hide it from the billing screen)
          </label>
          {editing && (
            <p className="text-sm text-muted-foreground">
              Memberships already sold keep what they were sold with.
            </p>
          )}
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : editing ? "Save" : "Add membership"}
            </Button>
            {editing && (
              <Button type="button" variant="ghost" onClick={reset}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}

      {memberships.length === 0 ? (
        <EmptyState>No memberships yet.</EmptyState>
      ) : (
        <ul aria-label="Memberships" className="flex flex-col divide-y rounded-xl border bg-card">
          {memberships.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">
                  {m.name}
                  {!m.isActive && (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      (not on sale)
                    </span>
                  )}
                </span>
                <span className="text-sm text-muted-foreground">
                  {describeMembership(m, nameOf, money)}
                </span>
                {m.services.some((s) => !serviceOf.has(s.serviceId)) && (
                  <span className="text-sm text-destructive">
                    Can&apos;t be sold: a service in it was removed. Edit the membership to replace
                    it.
                  </span>
                )}
              </div>
              <span className="text-sm font-medium tabular-nums">{money(m.price)}</span>
              {canEdit && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Edit ${m.name}`}
                  onClick={() => edit(m)}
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
                      aria-label={`Remove ${m.name}`}
                    >
                      Remove
                    </Button>
                  }
                  title={`Stop selling ${m.name}?`}
                  description="Customers who bought it can still use it."
                  confirmLabel="Remove"
                  onConfirm={() => remove(m)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
