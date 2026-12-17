import Link from "next/link";

import { isAppError } from "@/lib/errors";
import { buildNavigation } from "@/modules/tenants";

import { getWorkspaceContext } from "../_lib/require-workspace";

/**
 * The sidebar: Dashboard, then each available module's pages the user may
 * see (buildNavigation). Reads the session, so it streams inside <Suspense>.
 * Pages redirect when there is no session or business; the nav just hides.
 */
export async function WorkspaceNav() {
  let sections;
  try {
    sections = buildNavigation(await getWorkspaceContext());
  } catch (error) {
    if (isAppError(error) && !error.isServerError) return null;
    throw error;
  }

  return (
    <nav aria-label="Workspace" className="flex flex-col gap-4 text-sm">
      {sections.map((section) => (
        <div key={section.module ?? "home"} className="flex flex-col gap-1">
          {section.title && (
            <p className="px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {section.title}
            </p>
          )}
          {section.links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="rounded-md px-2 py-1.5 hover:bg-muted"
            >
              {link.label}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}
