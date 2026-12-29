import type { ReactNode } from "react";

import { GlobalSearch } from "@/components/layouts/global-search";
import { MobileNav } from "@/components/layouts/mobile-nav";
import type { NavGroup } from "@/components/layouts/nav";
import { NotificationPopover } from "@/components/layouts/notification-popover";
import { SidebarNav } from "@/components/layouts/sidebar-nav";
import { isAppError } from "@/lib/errors";
import { buildNavigation } from "@/modules/tenants";
import type { RequestContext } from "@/modules/tenants/server";

import { getWorkspaceContext } from "../_lib/require-workspace";

/**
 * The parts of the workspace shell that follow the person: Dashboard, then
 * each available module's pages they may see (buildNavigation). They read the
 * session, so each streams inside <Suspense>. Pages redirect when there is no
 * session or business; the shell just leaves these out.
 */
async function shellContext(): Promise<RequestContext | null> {
  try {
    return await getWorkspaceContext();
  } catch (error) {
    if (isAppError(error) && !error.isServerError) return null;
    throw error;
  }
}

function navGroups(ctx: RequestContext): NavGroup[] {
  return buildNavigation(ctx).map(({ module, title, links }) => ({
    key: module ?? "home",
    title,
    links,
  }));
}

export async function WorkspaceNav() {
  const ctx = await shellContext();
  return ctx && <SidebarNav label="Workspace" groups={navGroups(ctx)} collapsible />;
}

export async function WorkspaceMobileNav({ children }: { children?: ReactNode }) {
  const ctx = await shellContext();
  return (
    ctx && (
      <MobileNav label="Workspace" groups={navGroups(ctx)}>
        {children}
      </MobileNav>
    )
  );
}

/** Search and notifications. */
export async function WorkspaceTools() {
  const ctx = await shellContext();
  if (!ctx) return null;
  return (
    <>
      <GlobalSearch
        tenantId={ctx.tenant.id}
        pages={navGroups(ctx).flatMap((group) => group.links)}
        canSearchCustomers={ctx.permissions.has("core.customer.view")}
      />
      <NotificationPopover userKey={ctx.userId} />
    </>
  );
}
