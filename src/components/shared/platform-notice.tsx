import { AlertTriangle, Info, OctagonAlert } from "lucide-react";

import { getPlatformNotice } from "@/modules/saas/server";

const STYLE = {
  info: { Icon: Info, className: "bg-info/10 text-info" },
  warning: {
    Icon: AlertTriangle,
    className: "bg-warning/10 text-warning",
  },
  critical: {
    Icon: OctagonAlert,
    className: "bg-destructive/10 text-destructive",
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
