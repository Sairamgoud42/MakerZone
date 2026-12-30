"use client";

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
import {
  COMMISSION_TARGETS,
  COMMISSION_TARGET_LABELS,
  byCommissionTarget,
  describeCommissionRate,
  describeCommissionTarget,
  type CommissionRateType,
  type CommissionRule,
  type CommissionTarget,
} from "@/modules/salon";

import {
  createCommissionRuleAction,
  deleteCommissionRuleAction,
  updateCommissionRuleAction,
} from "./actions";

interface Option {
  id: string;
  name: string;
}

interface Form {
  staffId: string;
  appliesTo: CommissionTarget;
  categoryId: string;
  serviceId: string;
  rateType: CommissionRateType;
  rate: string;
}

const BLANK: Form = {
  staffId: "",
  appliesTo: "services",
  categoryId: "",
  serviceId: "",
  rateType: "percent",
  rate: "",
};

function problemsOf(result: Extract<ActionResult, { ok: false }>): string {
  const issues = result.error.issues ?? [];
  return issues.length > 0 ? issues.map((i) => i.message).join(" ") : result.error.message;
}

/** Commission rules, by person, with an add / edit form (Task 11.3). */
export function RuleManager({
  rules,
  staff,
  categories,
  services,
  currency,
  canManage,
}: {
  rules: CommissionRule[];
  /** Everyone, former staff too: a rule of theirs is still named. */
  staff: (Option & { isActive: boolean })[];
  categories: Option[];
  services: Option[];
  currency: string;
  canManage: boolean;
}) {
  const [editing, setEditing] = useState<CommissionRule | null>(null);
  const [form, setForm] = useState<Form>(BLANK);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  const names = {
    services: new Map(services.map((s) => [s.id, s.name])),
    categories: new Map(categories.map((c) => [c.id, c.name])),
  };
  const staffName = new Map(
    staff.map((s) => [s.id, s.isActive ? s.name : `${s.name} (former staff)`]),
  );
  const whose = (id: string | null) => (id ? (staffName.get(id) ?? "Someone") : "Everyone");
  const label = (rule: CommissionRule) =>
    `${whose(rule.staffId)}: ${describeCommissionTarget(rule, names)}`;

  // People's own rules first, as they come first when a bill is paid.
  const groups = [...new Set(rules.map((r) => r.staffId))]
    .map((id) => ({
      id,
      name: whose(id),
      rules: rules.filter((r) => r.staffId === id).sort(byCommissionTarget),
    }))
    .sort((a, b) => Number(!a.id) - Number(!b.id) || a.name.localeCompare(b.name));

  const reset = () => {
    setEditing(null);
    setProblem(null);
    setForm(BLANK);
  };
  const edit = (rule: CommissionRule) => {
    setEditing(rule);
    setProblem(null);
    setForm({ ...BLANK, rateType: rule.rateType, rate: String(rule.rate) });
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    startTransition(async () => {
      const { rateType, rate } = form;
      const result = editing
        ? await updateCommissionRuleAction(editing.id, { rateType, rate })
        : await createCommissionRuleAction({
            staffId: form.staffId,
            appliesTo: form.appliesTo,
            categoryId: form.appliesTo === "category" ? form.categoryId : "",
            serviceId: form.appliesTo === "service" ? form.serviceId : "",
            rateType,
            rate,
          });
      if (!result.ok) {
        setProblem(problemsOf(result));
        return;
      }
      toast.success(editing ? "Saved." : "Added.");
      reset();
    });
  };
  const remove = async (rule: CommissionRule) => {
    const result = await deleteCommissionRuleAction(rule.id);
    if (result.ok) {
      toast.success("Removed.");
      if (editing?.id === rule.id) reset();
    } else toast.error(result.error.message);
  };

  return (
    <div className="flex flex-col gap-6">
      {canManage && (
        <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">
            {editing ? `Edit ${label(editing)}` : "Add a rule"}
          </h2>
          <div className="flex flex-wrap gap-3">
            {!editing && (
              <>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="rule-staff">Who</Label>
                  <NativeSelect
                    id="rule-staff"

                    value={form.staffId}
                    onChange={(e) => set({ staffId: e.target.value })}
                  >
                    <NativeSelectOption value="">Everyone</NativeSelectOption>
                    {staff
                      .filter((s) => s.isActive)
                      .map((s) => (
                        <NativeSelectOption key={s.id} value={s.id}>
                          {s.name}
                        </NativeSelectOption>
                      ))}
                  </NativeSelect>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="rule-for">For</Label>
                  <NativeSelect
                    id="rule-for"

                    value={form.appliesTo}
                    onChange={(e) => set({ appliesTo: e.target.value as CommissionTarget })}
                  >
                    {COMMISSION_TARGETS.map((t) => (
                      <NativeSelectOption key={t} value={t}>
                        {COMMISSION_TARGET_LABELS[t]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
                {form.appliesTo === "category" && (
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="rule-category">Category</Label>
                    <NativeSelect
                      id="rule-category"
                      required

                      value={form.categoryId}
                      onChange={(e) => set({ categoryId: e.target.value })}
                    >
                      <NativeSelectOption value="">Choose…</NativeSelectOption>
                      {categories.map((c) => (
                        <NativeSelectOption key={c.id} value={c.id}>
                          {c.name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </div>
                )}
                {form.appliesTo === "service" && (
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="rule-service">Service</Label>
                    <NativeSelect
                      id="rule-service"
                      required

                      value={form.serviceId}
                      onChange={(e) => set({ serviceId: e.target.value })}
                    >
                      <NativeSelectOption value="">Choose…</NativeSelectOption>
                      {services.map((s) => (
                        <NativeSelectOption key={s.id} value={s.id}>
                          {s.name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </div>
                )}
              </>
            )}
            <div className="flex flex-col gap-1">
              <Label htmlFor="rule-type">They earn</Label>
              <NativeSelect
                id="rule-type"

                value={form.rateType}
                onChange={(e) => set({ rateType: e.target.value as CommissionRateType })}
              >
                <NativeSelectOption value="percent">A percentage</NativeSelectOption>
                <NativeSelectOption value="amount">An amount each time</NativeSelectOption>
              </NativeSelect>
            </div>
            <div className="flex w-32 flex-col gap-1">
              <Label htmlFor="rule-rate">
                {form.rateType === "percent" ? "Percent" : "Amount"}
              </Label>
              <Input
                id="rule-rate"
                required
                inputMode="decimal"
                placeholder={form.rateType === "percent" ? "10" : "50"}
                value={form.rate}
                onChange={(e) => set({ rate: e.target.value })}
              />
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            A new or changed rule applies to bills paid from now on. Use 0 where nothing is earned.
          </p>
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : editing ? "Save" : "Add rule"}
            </Button>
            {editing && (
              <Button type="button" variant="ghost" onClick={reset}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}

      {groups.length === 0 ? (
        <EmptyState>No rules yet, so no one earns commission.</EmptyState>
      ) : (
        groups.map((group) => (
          <section key={group.id ?? "everyone"} className="flex flex-col gap-2">
            <h2 className="text-sm font-medium">{group.name}</h2>
            <ul
              aria-label={group.name}
              className="flex flex-col divide-y rounded-xl border bg-card"
            >
              {group.rules.map((rule) => (
                <li key={rule.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
                  <span className="min-w-0 flex-1">{describeCommissionTarget(rule, names)}</span>
                  <span className="font-medium tabular-nums">
                    {describeCommissionRate(rule, (n) => formatMoney(n, currency))}
                  </span>
                  {canManage && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Edit ${label(rule)}`}
                        onClick={() => edit(rule)}
                      >
                        Edit
                      </Button>
                      <ConfirmDialog
                        trigger={
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            aria-label={`Remove ${label(rule)}`}
                          >
                            Remove
                          </Button>
                        }
                        title={`Remove the rule "${label(rule)}"?`}
                        description="What was already earned stays."
                        confirmLabel="Remove"
                        onConfirm={() => remove(rule)}
                      />
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
