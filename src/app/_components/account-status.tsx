// The signed-in parts of the top bar: the business / branch switcher and the
// account menu (or a sign-in link). They read the session and cookies, so they
// must render inside <Suspense> (Cache Components).
import Link from "next/link";
import { cache } from "react";

import { UserMenu } from "@/components/layouts/user-menu";
import { Button } from "@/components/ui/button";
import { logger } from "@/lib/logger";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadWorkspaceContext, readActiveContextCookies } from "@/modules/tenants/server";

import { signOutAllFormAction, signOutFormAction } from "../(auth)/actions";
import { WorkspaceSwitcher } from "./workspace-switcher";

/** Once per request: the switcher and the menu share it. Null when signed out. */
const loadAccount = cache(async () => {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) return null;
  // The header still renders if the workspaces cannot be loaded.
  const context = await loadWorkspaceContext(supabase, await readActiveContextCookies()).catch(
    (err: unknown) => {
      logger.warn("workspaces unavailable", { err });
      return null;
    },
  );
  return { email: data.claims.email as string | undefined, context };
});

export async function AccountSwitcher() {
  const account = await loadAccount();
  if (!account?.context) return null;
  const { active, workspaces } = account.context;
  return active ? (
    <WorkspaceSwitcher workspaces={workspaces} active={active} />
  ) : (
    <span className="text-sm text-muted-foreground" data-testid="no-workspace">
      No business yet
    </span>
  );
}

export async function AccountMenu() {
  const account = await loadAccount();
  if (!account) {
    return (
      <Button asChild variant="outline" size="sm">
        <Link href="/login">Sign in</Link>
      </Button>
    );
  }
  return (
    <UserMenu
      email={account.email}
      links={
        account.context?.active
          ? [
              { label: "Notifications", href: "/settings/notifications" },
              { label: "Security", href: "/settings/security" },
            ]
          : []
      }
      signOut={signOutFormAction}
      signOutEverywhere={signOutAllFormAction}
    />
  );
}
