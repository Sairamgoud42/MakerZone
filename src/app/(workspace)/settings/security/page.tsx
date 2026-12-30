import type { Metadata } from "next";
import { TriangleAlert } from "lucide-react";
import { Suspense } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import {
  getMfaStatus,
  listSignInActivity,
  type SignInActivity,
  type SignInEvent,
} from "@/modules/auth/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { Authenticator } from "./authenticator";

export const metadata: Metadata = { title: "Security" };

const EVENT_LABEL: Record<SignInEvent, string> = {
  login: "Signed in",
  login_failed: "Wrong password",
  login_locked: "Sign-in paused after too many wrong passwords",
  logout_all: "Signed out everywhere",
  mfa_verified: "Code accepted",
  mfa_failed: "Wrong code",
  mfa_enrolled: "Two-step sign-in turned on",
  mfa_removed: "Two-step sign-in turned off",
  password_changed: "Password changed",
};
const WARNING: ReadonlySet<SignInEvent> = new Set(["login_failed", "login_locked", "mfa_failed"]);

function Activity({ items, timeZone }: { items: SignInActivity[]; timeZone: string }) {
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing in the last 30 days.</p>;
  }
  const when = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  return (
    <ul aria-label="Sign-in activity" className="flex flex-col divide-y text-sm">
      {items.map((item, i) => (
        <li key={`${item.occurredAt}-${i}`} className="flex flex-wrap justify-between gap-2 py-2">
          <span
            className={
              WARNING.has(item.event) ? "flex items-center gap-1.5 text-destructive" : undefined
            }
          >
            {WARNING.has(item.event) && <TriangleAlert aria-hidden className="size-4 shrink-0" />}
            {EVENT_LABEL[item.event]}
          </span>
          <span className="text-muted-foreground">
            {when.format(new Date(item.occurredAt))}
            {item.ip && ` · ${item.ip}`}
          </span>
        </li>
      ))}
    </ul>
  );
}

// /settings/security: the signed-in member's two-step sign-in and recent
// sign-in activity (Task 11.9). Personal: every member has it.
async function Security() {
  const ctx = await requireWorkspacePage("/settings/security");
  const [status, activity, timeZone] = await Promise.all([
    getMfaStatus(ctx.client),
    listSignInActivity(ctx.client),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <SectionCard title="Two-step sign-in">
        <Authenticator factorId={status.verifiedFactorId} />
      </SectionCard>
      <SectionCard
        title="Recent sign-in activity"
        description={
          <>
            Sign-ins and attempts on your account in the last 30 days. After 5 wrong passwords in 15
            minutes, signing in pauses for 15 minutes. Something you don&apos;t recognise? Change
            your password and turn on two-step sign-in.
          </>
        }
      >
        <Activity items={activity} timeZone={timeZone} />
      </SectionCard>
    </div>
  );
}

export default function SecurityPage() {
  return (
    <PageContainer>
      <PageHeader title="Security" help="security" />
      <Suspense fallback={<CardSkeleton />}>
        <Security />
      </Suspense>
    </PageContainer>
  );
}
