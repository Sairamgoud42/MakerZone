import type { Metadata } from "next";
import { Suspense } from "react";

import { SectionCard } from "@/components/shared/section-card";
import { PageHeader } from "@/components/shared/page-header";
import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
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
    <div className="flex max-w-3xl flex-col gap-6">
      {settings.map((s) => {
        const definition = SETTINGS[s.key as keyof typeof SETTINGS];
        return (
          <SectionCard
            key={s.key}
            title={definition.label}
            description={
              <>
                {s.description && <span className="block">{s.description}</span>}
                <span className="block text-xs">
                  <span className="font-mono">{s.key}</span> · changed{" "}
                  {dateTime.format(new Date(s.updatedAt))}
                  {s.updatedByEmail ? ` by ${s.updatedByEmail}` : ""}
                </span>
              </>
            }
          >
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
          </SectionCard>
        );
      })}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Settings"
        description={
          <>Platform-wide configuration. Every change needs a reason and goes into the audit log.</>
        }
      />
      <Suspense fallback={<CardSkeleton />}>
        <Settings />
      </Suspense>
    </PageContainer>
  );
}
