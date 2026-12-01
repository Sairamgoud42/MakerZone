import { AlertTriangle, Info, OctagonAlert } from "lucide-react";

import { getPlatformNotice } from "@/modules/saas/server";

const STYLE = {
  info: { Icon: Info, className: "bg-sky-50 text-sky-900 dark:bg-sky-950 dark:text-sky-100" },
  warning: {
    Icon: AlertTriangle,
    className: "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
  },
  critical: {
    Icon: OctagonAlert,
    className: "bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100",
  },
} as const;

/**
 * The platform's maintenance banner (Super Admin → Settings), on every page.
 * Cached; render inside <Suspense>.
 */
export async function PlatformNotice() {
  const notice = await getPlatformNotice();
  if (!notice) return null;
  const { Icon, className } = STYLE[notice.level];
  return (
    <div
      role={notice.level === "info" ? "status" : "alert"}
      className={`flex items-center justify-center gap-2 px-4 py-2 text-center text-sm ${className}`}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      <span>{notice.message}</span>
    </div>
  );
}
