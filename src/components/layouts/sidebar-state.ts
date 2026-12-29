"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether the desktop sidebar is collapsed: `data-sidebar` on <html>, which
 * the `sidebar-collapsed:` variant styles, remembered in localStorage. The
 * inline script sets it before the first paint, so nothing jumps.
 */
const KEY = "mz-sidebar";
const COLLAPSED = "collapsed";

export const SIDEBAR_SCRIPT = `try{if(localStorage.getItem("${KEY}")==="${COLLAPSED}")document.documentElement.dataset.sidebar="${COLLAPSED}"}catch(e){}`;

const listeners = new Set<() => void>();

function apply(collapsed: boolean) {
  if (collapsed) document.documentElement.dataset.sidebar = COLLAPSED;
  else delete document.documentElement.dataset.sidebar;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Arrived by a link (from sign-in, say), so the script never ran.
  try {
    if (localStorage.getItem(KEY) === COLLAPSED && !isCollapsed()) apply(true);
  } catch {
    // Storage blocked: the sidebar just isn't remembered.
  }
  return () => {
    listeners.delete(listener);
  };
}

const isCollapsed = () => document.documentElement.dataset.sidebar === COLLAPSED;

export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribe, isCollapsed, () => false);
}

export function setSidebarCollapsed(collapsed: boolean) {
  apply(collapsed);
  try {
    localStorage.setItem(KEY, collapsed ? COLLAPSED : "expanded");
  } catch {
    // As above.
  }
}
