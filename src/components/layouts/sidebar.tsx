"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

import { SIDEBAR_SCRIPT, setSidebarCollapsed, useSidebarCollapsed } from "./sidebar-state";

/** The desktop sidebar: its navigation, and a button that folds it to icons. */
export function Sidebar({ children }: { children: ReactNode }) {
  const collapsed = useSidebarCollapsed();
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <>
      {/* Runs while the page is parsed; inert when React renders it in the browser. */}
      <script
        type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: SIDEBAR_SCRIPT }}
      />
      <aside className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-60 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground transition-[width] duration-150 md:flex sidebar-collapsed:w-16">
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">{children}</div>
        <div className="border-t p-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setSidebarCollapsed(!collapsed)}
            className="w-full justify-start gap-2 px-2.5 text-muted-foreground aria-expanded:bg-transparent sidebar-collapsed:justify-center"
          >
            <Icon aria-hidden />
            <span className="sidebar-collapsed:hidden">Collapse</span>
          </Button>
        </div>
      </aside>
    </>
  );
}
