"use client";

import { Menu } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

import type { NavGroup } from "./nav";
import { SidebarNav } from "./sidebar-nav";

/** The navigation on small screens: a drawer that closes when you go somewhere. */
export function MobileNav({
  label,
  groups,
  basePath,
  children,
}: {
  label: string;
  groups: readonly NavGroup[];
  basePath?: string;
  /** Above the links: the business and branch switcher. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Open menu" className="md:hidden">
          <Menu aria-hidden />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" aria-describedby={undefined} className="gap-0">
        <SheetHeader className="h-14 justify-center border-b py-0">
          <SheetTitle>Menu</SheetTitle>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-4">
          {children}
          <SidebarNav
            label={label}
            groups={groups}
            basePath={basePath}
            onNavigate={() => setOpen(false)}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
