import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import type { HelpTopic } from "@/modules/support";

import { HelpLink } from "./help-link";

export interface Crumb {
  label: string;
  href: string;
}

/** A page's title, what it is for, the way back up and its main actions. */
export function PageHeader({
  title,
  description,
  breadcrumbs = [],
  actions,
  help,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** The pages above this one, outermost first; the title is the current page. */
  breadcrumbs?: readonly Crumb[];
  actions?: ReactNode;
  /** A help centre topic: shows a Help link to its articles (contextual help, Task 12.3). */
  help?: HelpTopic;
}) {
  return (
    <header className="flex flex-col gap-2">
      {breadcrumbs.length > 0 && (
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
            {breadcrumbs.map((crumb) => (
              <li key={crumb.href} className="flex items-center gap-1">
                <Link
                  href={crumb.href}
                  className="rounded-sm outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {crumb.label}
                </Link>
                <ChevronRight aria-hidden className="size-3.5" />
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1 sm:flex-1 sm:basis-80">
          <h1 className="font-heading text-2xl font-semibold tracking-tight wrap-break-word">
            {title}
          </h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {(actions || help) && (
          <div className="flex flex-wrap items-center gap-2">
            {help && <HelpLink topic={help} />}
            {actions}
          </div>
        )}
      </div>
    </header>
  );
}
