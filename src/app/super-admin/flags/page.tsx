import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { listFlags, type AdminFlag } from "@/modules/saas/server";

import { requireAdminPage } from "../_lib/require-admin";
import { NewFlagForm, TYPE_LABEL } from "./flag-forms";

export const metadata: Metadata = { title: "Feature flags" };

/** One line saying who gets the flag. */
function summary(f: AdminFlag): string {
  const parts = [
    f.global
      ? `${f.global.enabled ? "On" : "Off"} for ${f.global.rolloutPercent === null ? "everyone" : `${f.global.rolloutPercent}%`}`
      : `${f.defaultEnabled ? "On" : "Off"} by default`,
  ];
  if (f.plans.length) parts.push(`${f.plans.length} plan rule${f.plans.length === 1 ? "" : "s"}`);
  if (f.tenants.length)
    parts.push(`${f.tenants.length} business rule${f.tenants.length === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

async function Flags() {
  const ctx = await requireAdminPage();
  const flags = await listFlags(ctx.client);
  return (
    <>
      {flags.length === 0 ? (
        <p className="text-sm text-muted-foreground">No feature flags yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                {["Flag", "Type", "Who gets it"].map((h) => (
                  <th key={h} scope="col" className="px-4 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {flags.map((f) => (
                <tr key={f.key} className="border-t align-top">
                  <td className="px-4 py-2">
                    <Link href={`/flags/${f.key}`} className="font-mono hover:underline">
                      {f.key}
                    </Link>
                    <div className="text-xs text-muted-foreground">{f.description}</div>
                  </td>
                  <td className="px-4 py-2">{TYPE_LABEL[f.type]}</td>
                  <td className="px-4 py-2">{summary(f)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ctx.role === "super_admin" && (
        <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <h2 className="font-heading text-base font-semibold">New flag</h2>
          <NewFlagForm />
          <p className="text-xs text-muted-foreground">
            Release and beta flags start off; kill switches start on and are switched off when a
            risky path misbehaves.
          </p>
        </section>
      )}
    </>
  );
}

export default function FlagsPage() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-10">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Feature flags</h1>
        <p className="text-sm text-muted-foreground">
          Who gets a feature: a business rule wins over its plan&apos;s rule, which wins over the
          global rule (optionally a percentage rollout), then the default. Changes apply at once.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Flags />
      </Suspense>
    </div>
  );
}
