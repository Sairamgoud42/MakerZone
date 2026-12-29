import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type StatusTone = "success" | "warning" | "info" | "danger" | "brand" | "neutral";

const TONE: Record<StatusTone, string> = {
  success: "border-success/25 bg-success/10 text-success dark:bg-success/15",
  warning: "border-warning/25 bg-warning/10 text-warning dark:bg-warning/15",
  info: "border-info/25 bg-info/10 text-info dark:bg-info/15",
  danger: "border-destructive/25 bg-destructive/10 text-destructive dark:bg-destructive/15",
  brand: "border-primary/25 bg-primary/10 text-foreground",
  neutral: "border-border bg-muted text-muted-foreground",
};

/** A record's status as a pill. The words carry it; the tone and icon only help. */
export function StatusBadge({
  tone,
  icon: Icon,
  className,
  children,
}: {
  tone: StatusTone;
  icon?: LucideIcon;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Badge variant="outline" className={cn(TONE[tone], className)}>
      {Icon && <Icon aria-hidden />}
      {children}
    </Badge>
  );
}
