"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useState } from "react";

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { activeHref, type NavGroup, type NavLinkItem } from "./nav";
import { NavIcon } from "./nav-icon";
import { useSidebarCollapsed } from "./sidebar-state";

interface Props {
  /** Names the landmark: "Workspace", "Admin". */
  label: string;
  groups: readonly NavGroup[];
  /** See activeHref. */
  basePath?: string;
  /** In the desktop sidebar, which folds to icons (the mobile drawer doesn't). */
  collapsible?: boolean;
  onNavigate?: () => void;
}

/** The links, with the current page marked. */
export function SidebarNav(props: Props) {
  return (
    // The path of a page with an id isn't known while prerendering.
    <Suspense fallback={<NavList {...props} active={null} />}>
      <CurrentNavList {...props} />
    </Suspense>
  );
}

function CurrentNavList(props: Props) {
  const hrefs = props.groups.flatMap((group) => group.links.map((link) => link.href));
  return <NavList {...props} active={activeHref(usePathname(), hrefs, props.basePath)} />;
}

function NavList({
  label,
  groups,
  collapsible = false,
  onNavigate,
  active,
}: Props & { active: string | null }) {
  return (
    <TooltipProvider>
      <nav aria-label={label} className="flex flex-col gap-5 text-sm">
        {groups.map((group) => (
          <div key={group.key} className="flex flex-col gap-0.5">
            {group.title && (
              <p
                className={cn(
                  "px-2.5 pb-1 text-xs font-medium text-muted-foreground",
                  collapsible && "sidebar-collapsed:sr-only",
                )}
              >
                {group.title}
              </p>
            )}
            {group.links.map((link) => (
              <NavItem
                key={link.href}
                link={link}
                current={link.href === active}
                collapsible={collapsible}
                onNavigate={onNavigate}
              />
            ))}
          </div>
        ))}
      </nav>
    </TooltipProvider>
  );
}

function NavItem({
  link,
  current,
  collapsible,
  onNavigate,
}: {
  link: NavLinkItem;
  current: boolean;
  collapsible: boolean;
  onNavigate?: () => void;
}) {
  const collapsed = useSidebarCollapsed() && collapsible;
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open && collapsed} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <Link
          href={link.href}
          aria-current={current ? "page" : undefined}
          onClick={onNavigate}
          className={cn(
            "flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-muted-foreground transition-colors outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-3 focus-visible:ring-sidebar-ring/50",
            "aria-[current=page]:bg-primary/10 aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:[&_svg]:text-primary",
            collapsible && "sidebar-collapsed:justify-center sidebar-collapsed:px-0",
          )}
        >
          <NavIcon href={link.href} className="size-4 shrink-0" />
          <span className={cn("truncate", collapsible && "sidebar-collapsed:sr-only")}>
            {link.label}
          </span>
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {link.label}
      </TooltipContent>
    </Tooltip>
  );
}
