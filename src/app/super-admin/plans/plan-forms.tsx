"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/http/action-result";
import type { BillingCycle } from "@/modules/saas";

import {
  createPlanAction,
  savePlanAction,
  setModulePriceAction,
  setPlanFeatureAction,
  setPlanLimitAction,
  setPlanModulesAction,
  setPlanPriceAction,
} from "./actions";

/** Runs an action; toasts the outcome (and how many businesses were recomputed). */
function useSave() {
  const [pending, startTransition] = useTransition();
  const save = (
    action: () => Promise<ActionResult<unknown>>,
    success: string,
    onDone?: () => void,
  ) =>
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error.issues?.[0]?.message ?? result.error.message);
        return;
      }
      const n = (result.data as { businessesRecomputed?: number } | undefined)
        ?.businessesRecomputed;
      toast.success(n ? `${success} · ${n} business${n === 1 ? "" : "es"} updated` : success);
      onDone?.();
    });
  return { pending, save };
}

/** Empty input = null (no price / no limit). */
const numberOrNull = (value: string) => (value.trim() === "" ? null : Number(value));

export function NewPlanForm() {
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const { pending, save } = useSave();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save(() => createPlanAction({ key, name }), "Plan created");
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        Key
        <Input
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="e.g. clinic_pro"
          required
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        Name
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Clinic Pro"
          required
        />
      </label>
      <Button type="submit" disabled={pending || !key || !name}>
        New plan
      </Button>
      <p className="w-full text-xs text-muted-foreground">
        New plans start hidden. Set prices, modules and limits, then make it public.
      </p>
    </form>
  );
}

export function PriceEditor({
  target,
  kind,
  cycle,
  current,
}: {
  target: string;
  kind: "plan" | "module";
  cycle: BillingCycle;
  current: number | null;
}) {
  const [value, setValue] = useState(current === null ? "" : String(current));
  const { pending, save } = useSave();
  const changed = numberOrNull(value) !== current;
  const action = kind === "plan" ? setPlanPriceAction : setModulePriceAction;

  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save(() => action(target, cycle, { amount: numberOrNull(value) }), "Price saved");
      }}
    >
      <span className="text-sm text-muted-foreground">₹</span>
      <Input
        aria-label={`${cycle === "monthly" ? "Monthly" : "Yearly"} price`}
        inputMode="decimal"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Not offered"
        className="h-8 w-32"
      />
      <Button type="submit" size="sm" variant="outline" disabled={pending || !changed}>
        Save
      </Button>
    </form>
  );
}

interface PlanDetails {
  key: string;
  name: string;
  description: string | null;
  isPublic: boolean;
  isCustom: boolean;
  isActive: boolean;
  trialDays: number;
  graceDays: number;
  readOnlyDays: number;
  sort: number;
}

export function PlanDetailsForm({ plan }: { plan: PlanDetails }) {
  const [form, setForm] = useState(plan);
  const { pending, save } = useSave();
  const set = <K extends keyof PlanDetails>(key: K, value: PlanDetails[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const {
          name,
          description,
          isPublic,
          isCustom,
          isActive,
          trialDays,
          graceDays,
          readOnlyDays,
          sort,
        } = form;
        const values = {
          name,
          description,
          isPublic,
          isCustom,
          isActive,
          trialDays,
          graceDays,
          readOnlyDays,
          sort,
        };
        save(() => savePlanAction(plan.key, values), "Plan saved");
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm">
          Name
          <Input value={form.name} onChange={(e) => set("name", e.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          Sort order
          <Input
            type="number"
            min={0}
            value={form.sort}
            onChange={(e) => set("sort", Number(e.target.value))}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm sm:col-span-2">
          Description
          <Input
            value={form.description ?? ""}
            onChange={(e) => set("description", e.target.value || null)}
          />
        </label>
        {(
          [
            ["trialDays", "Trial days", 365],
            ["graceDays", "Grace days after a failed payment", 90],
            ["readOnlyDays", "Read-only days before suspension", 365],
          ] as const
        ).map(([key, label, max]) => (
          <label key={key} className="flex flex-col gap-1.5 text-sm">
            {label}
            <Input
              type="number"
              min={0}
              max={max}
              value={form[key]}
              onChange={(e) => set(key, Number(e.target.value))}
            />
          </label>
        ))}
      </div>
      <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="sr-only">Availability</legend>
        {(
          [
            ["isActive", "Active (can be chosen)"],
            ["isPublic", "Public (shown on the pricing page)"],
            ["isCustom", "Custom (priced per contract)"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form[key]}
              onChange={(e) => set(key, e.target.checked)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save details"}
        </Button>
      </div>
    </form>
  );
}

export function PlanModulesForm({
  planKey,
  options,
  selected,
}: {
  planKey: string;
  options: { key: string; name: string; isActive: boolean }[];
  selected: string[];
}) {
  const [chosen, setChosen] = useState(new Set(selected));
  const { pending, save } = useSave();
  const changed = chosen.size !== selected.length || selected.some((key) => !chosen.has(key));

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        save(() => setPlanModulesAction(planKey, { modules: [...chosen] }), "Modules saved");
      }}
    >
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        {options.map((m) => (
          <label key={m.key} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={chosen.has(m.key)}
              onChange={(e) =>
                setChosen((current) => {
                  const next = new Set(current);
                  if (e.target.checked) next.add(m.key);
                  else next.delete(m.key);
                  return next;
                })
              }
            />
            {m.name}
            {!m.isActive && <span className="text-xs text-muted-foreground">(switched off)</span>}
          </label>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Core modules are always included. Modules a chosen module needs are added automatically.
      </p>
      <div>
        <Button type="submit" size="sm" disabled={pending || !changed}>
          Save modules
        </Button>
      </div>
    </form>
  );
}

export function LimitRow({
  planKey,
  metric,
  name,
  soft,
  hard,
}: {
  planKey: string;
  metric: string;
  name: string;
  soft: number | null;
  hard: number | null;
}) {
  const [softValue, setSoft] = useState(soft === null ? "" : String(soft));
  const [hardValue, setHard] = useState(hard === null ? "" : String(hard));
  const { pending, save } = useSave();
  const changed = numberOrNull(softValue) !== soft || numberOrNull(hardValue) !== hard;

  return (
    <tr className="border-t">
      <th scope="row" className="px-3 py-2 text-left font-normal">
        {name}
      </th>
      <td className="px-3 py-2">
        <Input
          aria-label={`${name} warning level`}
          inputMode="numeric"
          value={softValue}
          onChange={(e) => setSoft(e.target.value)}
          placeholder="None"
          className="h-8 w-28"
        />
      </td>
      <td className="px-3 py-2">
        <Input
          aria-label={`${name} hard limit`}
          inputMode="numeric"
          value={hardValue}
          onChange={(e) => setHard(e.target.value)}
          placeholder="Unlimited"
          className="h-8 w-28"
        />
      </td>
      <td className="px-3 py-2">
        <Button
          size="sm"
          variant="outline"
          disabled={pending || !changed}
          onClick={() =>
            save(
              () =>
                setPlanLimitAction(planKey, metric, {
                  soft: numberOrNull(softValue),
                  hard: numberOrNull(hardValue),
                }),
              `${name} limit saved`,
            )
          }
        >
          Save
        </Button>
      </td>
    </tr>
  );
}

export function FeatureRow({
  planKey,
  feature,
  enabled,
  value,
}: {
  planKey: string;
  feature: string;
  enabled: boolean;
  value: unknown;
}) {
  const { pending, save } = useSave();
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
      <span>
        <span className="font-mono">{feature}</span>{" "}
        <span className="text-muted-foreground">
          {enabled ? "on" : "off"}
          {value !== null && value !== undefined ? ` · ${JSON.stringify(value)}` : ""}
        </span>
      </span>
      <span className="flex gap-1">
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() =>
            save(
              () => setPlanFeatureAction(planKey, feature, { enabled: !enabled, value }),
              `${feature} switched ${enabled ? "off" : "on"}`,
            )
          }
        >
          {enabled ? "Switch off" : "Switch on"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() =>
            save(() => setPlanFeatureAction(planKey, feature, null), `${feature} removed`)
          }
        >
          Remove
        </Button>
      </span>
    </li>
  );
}

export function AddFeatureForm({ planKey }: { planKey: string }) {
  const [feature, setFeature] = useState("");
  const [value, setValue] = useState("");
  const { pending, save } = useSave();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        let parsed: unknown;
        if (value.trim()) {
          try {
            parsed = JSON.parse(value);
          } catch {
            parsed = value.trim();
          }
        }
        save(
          () => setPlanFeatureAction(planKey, feature.trim(), { enabled: true, value: parsed }),
          `${feature} added`,
          () => {
            setFeature("");
            setValue("");
          },
        );
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        Feature
        <Input
          value={feature}
          onChange={(e) => setFeature(e.target.value)}
          placeholder="appointments.recurring"
          className="h-8"
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        Value (optional)
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="e.g. 12"
          className="h-8"
        />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={pending || !feature.trim()}>
        Add feature
      </Button>
    </form>
  );
}
