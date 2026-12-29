import { Search } from "lucide-react";
import type { ComponentProps } from "react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** A search box with its icon. Name it with aria-label. */
export function SearchInput({
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, "type"> & { "aria-label": string }) {
  return (
    <div className={cn("relative w-full", className)}>
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input type="search" className="pl-8" {...props} />
    </div>
  );
}
