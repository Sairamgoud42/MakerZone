"use client";

import { Circle, CircleCheck, CircleDashed } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";
import type { ChecklistItem } from "@/modules/tenants";

const STATUS_LABEL = { done: "done", skipped: "skipped", todo: "to do" } as const;

function StatusIcon({ status }: { status: ChecklistItem["status"] }) {
  if (status === "done") {
    return <CircleCheck aria-hidden className="size-4 text-emerald-600 dark:text-emerald-400" />;
  }
  if (status === "skipped") {
    return <CircleDashed aria-hidden className="size-4 text-muted-foreground" />;
  }
  return <Circle aria-hidden className="size-4 text-muted-foreground" />;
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
    "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm",
    current && "bg-accent font-medium text-accent-foreground",
  );

  if (!item.href) {
    return <span className={cn(className, "text-muted-foreground")}>{content}</span>;
  }
  return (
    <Link
      href={item.href}
      aria-current={current ? "step" : undefined}
      className={cn(className, "hover:bg-accent")}
    >
      {content}
    </Link>
  );
}
