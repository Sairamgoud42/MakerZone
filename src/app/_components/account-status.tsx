// Signed-in email, the business/branch switcher and sign-out buttons, or a
// sign-in link. Reads the session and cookies, so it must render inside
// <Suspense> (Cache Components).
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { logger } from "@/lib/logger";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadWorkspaceContext, readActiveContextCookies } from "@/modules/tenants/server";

import { signOutAllFormAction, signOutFormAction } from "../(auth)/actions";
import { WorkspaceSwitcher } from "./workspace-switcher";

export async function AccountStatus() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const email = data?.claims.email as string | undefined;

  if (!data?.claims) {
    return (
      <Button asChild variant="outline" size="sm">
        <Link href="/login">Sign in</Link>
      </Button>
    );
  }

  // The header still renders if the workspaces cannot be loaded.
  const context = await loadWorkspaceContext(supabase, await readActiveContextCookies()).catch(
    (err: unknown) => {
      logger.warn("workspaces unavailable", { err });
      return null;
    },
  );

  return (
    <div className="flex items-center gap-2 text-sm">
      {context?.active ? (
        <WorkspaceSwitcher workspaces={context.workspaces} active={context.active} />
      ) : context ? (
        <span className="text-muted-foreground" data-testid="no-workspace">
          No business yet
        </span>
      ) : null}
      <span className="hidden text-muted-foreground sm:inline" data-testid="signed-in-as">
        {email}
      </span>
      {context?.active && (
        <Button asChild variant="ghost" size="sm">
          <Link href="/settings/notifications">Notifications</Link>
        </Button>
      )}
      {context?.active && (
        <Button asChild variant="ghost" size="sm">
          <Link href="/settings/security">Security</Link>
        </Button>
      )}
      <form action={signOutFormAction}>
        <Button type="submit" variant="outline" size="sm">
          Sign out
        </Button>
      </form>
      <form action={signOutAllFormAction}>
        <Button type="submit" variant="ghost" size="sm">
          Sign out everywhere
        </Button>
      </form>
    </div>
  );
}
