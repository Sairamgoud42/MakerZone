"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import type { ReactNode } from "react";

import { getQueryClient } from "@/lib/query";

/** Makes TanStack Query available to every Client Component. Mounted in the root layout. */
export function QueryProvider({ children }: { children: ReactNode }) {
  // Not useState: if React suspends during the first render it would discard the
  // state and create a new client. getQueryClient() keeps one client per browser.
  const queryClient = getQueryClient();

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {/* Devtools render nothing in production builds. */}
      <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />
    </QueryClientProvider>
  );
}
