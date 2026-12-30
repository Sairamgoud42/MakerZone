import Link from "next/link";

import { Button } from "@/components/ui/button";

/** Any address without a page. Also shown on business sites, so it names no one. */
export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-24 text-center">
      <p className="text-sm font-medium text-muted-foreground tabular-nums">404</p>
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        This page doesn&apos;t exist, or it has moved.
      </p>
      <Button asChild variant="outline">
        <Link href="/">Go to the start page</Link>
      </Button>
    </main>
  );
}
