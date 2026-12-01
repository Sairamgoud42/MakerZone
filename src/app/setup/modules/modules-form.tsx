"use client";

import { useState, useTransition, type FormEvent } from "react";

import { FormError } from "@/components/forms/form-error";
import { Button } from "@/components/ui/button";
import { moduleRegistry, type ModuleKey } from "@/modules/registry";
import { withRequiredModules } from "@/modules/tenants";

import { saveModulesAction } from "../actions";

export interface ModuleOption {
  key: ModuleKey;
  name: string;
  blurb: string | null;
}

export function ModulesForm({
  options,
  initial,
}: {
  options: ModuleOption[];
  initial: ModuleKey[];
}) {
  const [chosen, setChosen] = useState<ModuleKey[]>(initial);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  // Modules the choices need: shown as on and locked, with the reason.
  const required = new Map<ModuleKey, ModuleKey[]>();
  for (const key of chosen) {
    for (const dep of withRequiredModules([key])) {
      if (dep !== key && options.some((o) => o.key === dep)) {
        required.set(dep, [...(required.get(dep) ?? []), key]);
      }
    }
  }

  const toggle = (key: ModuleKey, on: boolean) =>
    setChosen((current) => (on ? [...current, key] : current.filter((k) => k !== key)));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      setError(undefined);
      const modules = [...new Set([...chosen, ...required.keys()])];
      const result = await saveModulesAction({ modules });
      if (!result.ok) setError(result.error.issues?.[0]?.message ?? result.error.message);
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <FormError message={error} />
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Modules</legend>
        {options.map((option) => {
          const neededBy = required.get(option.key);
          const checked = chosen.includes(option.key) || Boolean(neededBy);
          const id = `module-${option.key}`;
          return (
            <label
              key={option.key}
              htmlFor={id}
              className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[:checked]:border-primary"
            >
              <input
                id={id}
                type="checkbox"
                className="mt-1 size-4 accent-primary"
                checked={checked}
                disabled={Boolean(neededBy)}
                onChange={(event) => toggle(option.key, event.target.checked)}
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">{option.name}</span>
                {option.blurb && (
                  <span className="text-sm text-muted-foreground">{option.blurb}</span>
                )}
                {neededBy && (
                  <span className="text-sm text-muted-foreground">
                    Needed by {neededBy.map((key) => moduleRegistry[key].name).join(", ")}.
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </fieldset>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save and continue"}
        </Button>
      </div>
    </form>
  );
}
