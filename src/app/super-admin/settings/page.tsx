import type { Metadata } from "next";
import { Suspense } from "react";

import { isSettingKey, SETTINGS, type MaintenanceBanner } from "@/modules/saas";
import { listSettings } from "@/modules/saas/server";

import { dateTime } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";
import { BannerSetting, ValueSetting } from "./setting-forms";

export const metadata: Metadata = { title: "Settings" };

const display = (value: unknown) =>
  value === null ? "Not set" : typeof value === "object" ? JSON.stringify(value) : String(value);

async function Settings() {
  const ctx = await requireAdminPage();
  const settings = (await listSettings(ctx.client)).filter((s) => isSettingKey(s.key));
  const editable = ctx.role === "super_admin";

  return (
    <div className="flex flex-col gap-3">
      {settings.map((s) => {
        const definition = SETTINGS[s.key as keyof typeof SETTINGS];
        return (
          <section key={s.key} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
            <div>
              <h2 className="font-heading text-base font-semibold">{definition.label}</h2>
              {s.description && <p className="text-sm text-muted-foreground">{s.description}</p>}
              <p className="text-xs text-muted-foreground">
                <span className="font-mono">{s.key}</span> · changed{" "}
                {dateTime.format(new Date(s.updatedAt))}
                {s.updatedByEmail ? ` by ${s.updatedByEmail}` : ""}
              </p>
            </div>
            {!editable ? (
              <p className="text-sm">{display(s.value)}</p>
            ) : definition.kind === "banner" ? (
              <BannerSetting initial={s.value as MaintenanceBanner} />
            ) : (
              <ValueSetting
                settingKey={s.key}
                label={definition.label}
                kind={definition.kind}
                initial={s.value as string | number | null}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-6 py-10">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Platform-wide configuration. Every change needs a reason and goes into the audit log.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Settings />
      </Suspense>
    </div>
  );
}
