"use client";

import { Circle, CircleCheck, CircleDashed } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";
import type { ChecklistItem } from "@/modules/tenants";

const STATUS_LABEL = { done: "done", skipped: "skipped", todo: "to do" } as const;

function StatusIcon({ status }: { status: ChecklistItem["status"] }) {
  if (status === "done") {
    return <CircleCheck aria-hidden className="size-4 shrink-0 text-success" />;
  }
  if (status === "skipped") {
    return <CircleDashed aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
  }
  return <Circle aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

export function StepLink({ item, number }: { item: ChecklistItem; number: number }) {
  const pathname = usePathname();
  const current = item.href === pathname;
  const content = (
    <>
      <StatusIcon status={item.status} />
      <span>
        {number}. {item.title}
        <span className="sr-only"> ({STATUS_LABEL[item.status]})</span>
      </span>
    </>
  );
  const className = cn(
    "flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
    current && "bg-primary/10 font-medium",
  );

  if (!item.href) {
    return <span className={cn(className, "text-muted-foreground")}>{content}</span>;
  }
  return (
    <Link
      href={item.href}
      aria-current={current ? "step" : undefined}
      className={cn(className, !current && "hover:bg-accent")}
    >
      {content}
    </Link>
  );
}
