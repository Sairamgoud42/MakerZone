"use client";

import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BANNER_LEVELS, type MaintenanceBanner } from "@/modules/saas";

import { setSettingAction } from "./actions";

const selectClass =
  "h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

/** The shared part of every setting form: a reason and a save button. */
function SettingForm({
  settingKey,
  value,
  changed,
  children,
}: {
  settingKey: string;
  value: () => unknown;
  changed: boolean;
  children: ReactNode;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const result = await setSettingAction(settingKey, { value: value(), reason });
          if (result.ok) {
            toast.success("Setting saved");
            setReason("");
            setError(null);
          } else {
            setError(result.error.issues?.[0]?.message ?? result.error.message);
          }
        });
      }}
    >
      {children}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-56 flex-1 flex-col gap-1.5 text-sm">
          Reason for the change
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </label>
        <Button type="submit" size="sm" disabled={pending || !changed || reason.trim().length < 3}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

export function ValueSetting({
  settingKey,
  label,
  kind,
  initial,
}: {
  settingKey: string;
  label: string;
  kind: "number" | "text";
  initial: string | number | null;
}) {
  const start = initial === null ? "" : String(initial);
  const [value, setValue] = useState(start);
  return (
    <SettingForm
      settingKey={settingKey}
      changed={value !== start}
      value={() => (kind === "number" ? Number(value) : value)}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        {label}
        <Input
          type={kind === "number" ? "number" : "text"}
          step="any"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="max-w-sm"
        />
      </label>
    </SettingForm>
  );
}

export function BannerSetting({ initial }: { initial: MaintenanceBanner }) {
  const [banner, setBanner] = useState(initial);
  const changed = JSON.stringify(banner) !== JSON.stringify(initial);
  return (
    <SettingForm settingKey="ops.maintenance_banner" changed={changed} value={() => banner}>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={banner.enabled}
          onChange={(e) => setBanner({ ...banner, enabled: e.target.checked })}
        />
        Show the banner on every page (businesses, booking pages and this portal)
      </label>
      <div className="flex flex-wrap gap-2">
        <label className="flex min-w-72 flex-1 flex-col gap-1.5 text-sm">
          Message
          <Input
            value={banner.message}
            maxLength={300}
            onChange={(e) => setBanner({ ...banner, message: e.target.value })}
            placeholder="Planned maintenance tonight 11 pm–1 am IST"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          Level
          <select
            value={banner.level}
            onChange={(e) =>
              setBanner({ ...banner, level: e.target.value as MaintenanceBanner["level"] })
            }
            className={selectClass}
          >
            {BANNER_LEVELS.map((level) => (
              <option key={level} value={level}>
                {level === "info" ? "Information" : level === "warning" ? "Warning" : "Critical"}
              </option>
            ))}
          </select>
        </label>
      </div>
    </SettingForm>
  );
}
