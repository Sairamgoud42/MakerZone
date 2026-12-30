"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";

import { FormError } from "@/components/forms/form-error";
import { FormSkeleton } from "@/components/shared/loading-state";
import { Button } from "@/components/ui/button";
import type { ActionError } from "@/lib/http/action-result";

import { signOutFormAction } from "../../actions";
import { acceptInvitationAction, loadInvitationAction, type InvitationPageData } from "./actions";

// The token arrives after "#" (never sent to servers). It is kept in
// localStorage so it survives sign-up / email confirmation in another tab.
const STORAGE_KEY = "makerzone.invitation";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function takeToken(): string | null {
  const fromHash = new URLSearchParams(window.location.hash.slice(1)).get("token");
  if (fromHash) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: fromHash, savedAt: Date.now() }));
    history.replaceState(null, "", window.location.pathname);
    return fromHash;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as {
      token: string;
      savedAt: number;
    } | null;
    if (saved && Date.now() - saved.savedAt < MAX_AGE_MS) return saved.token;
  } catch {
    // Ignore unreadable storage.
  }
  localStorage.removeItem(STORAGE_KEY);
  return null;
}

type State =
  | { kind: "loading" }
  | { kind: "no-token" }
  | { kind: "error"; error: ActionError }
  | { kind: "ready"; token: string; data: InvitationPageData };

const CLOSED: Record<string, string> = {
  expired: "This invitation has expired. Ask the person who invited you to send a new one.",
  accepted: "This invitation has already been used.",
  revoked: "This invitation was withdrawn.",
};

export function AcceptInvitation() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [acceptError, setAcceptError] = useState<string>();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const token = takeToken();
    if (!token) {
      // Reading the URL hash / localStorage is only possible in the browser.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setState({ kind: "no-token" });
      return;
    }
    void loadInvitationAction(token).then((result) => {
      if (!result.ok) setState({ kind: "error", error: result.error });
      else setState({ kind: "ready", token, data: result.data });
    });
  }, []);

  if (state.kind === "loading") return <FormSkeleton fields={1} label="Loading invitation…" />;
  if (state.kind === "no-token") {
    return (
      <p className="text-sm text-muted-foreground">
        Open the link from your invitation email to join a business.
      </p>
    );
  }
  if (state.kind === "error") return <FormError message={state.error.message} />;

  const { invitation, signedInEmail } = state.data;
  const closed = CLOSED[invitation.status];
  if (closed) {
    localStorage.removeItem(STORAGE_KEY);
    return <FormError message={closed} />;
  }

  const intro = (
    <p className="text-sm">
      <span className="font-medium">{invitation.inviterName}</span> invited{" "}
      <span className="font-medium">{invitation.email}</span> to join{" "}
      <span className="font-medium">{invitation.tenantName}</span>.
    </p>
  );

  if (!signedInEmail) {
    return (
      <div className="flex flex-col gap-4">
        {intro}
        <p className="text-sm text-muted-foreground">
          Sign in or create an account with {invitation.email} to accept. If you create an account,
          confirm your email, then come back to this page.
        </p>
        <Button asChild>
          <Link href="/login?next=/invitations/accept">Sign in</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/signup">Create an account</Link>
        </Button>
      </div>
    );
  }

  if (signedInEmail.toLowerCase() !== invitation.email.toLowerCase()) {
    return (
      <div className="flex flex-col gap-4">
        {intro}
        <FormError
          message={`You are signed in as ${signedInEmail}. Sign in with ${invitation.email} to accept.`}
        />
        <form action={signOutFormAction}>
          <Button type="submit" variant="outline" className="w-full">
            Sign out
          </Button>
        </form>
      </div>
    );
  }

  const accept = () =>
    startTransition(async () => {
      const result = await acceptInvitationAction(state.token);
      if (!result.ok) setAcceptError(result.error.message);
      else localStorage.removeItem(STORAGE_KEY);
    });

  return (
    <div className="flex flex-col gap-4">
      {intro}
      <FormError message={acceptError} />
      <Button onClick={accept} disabled={pending}>
        {pending ? "Joining…" : `Join ${invitation.tenantName}`}
      </Button>
    </div>
  );
}
