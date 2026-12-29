"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/query";
import type { MarkReadInput } from "@/modules/notifications";
import type { InAppList } from "@/modules/notifications/server";

const PATH = "/api/v1/notifications";
const when = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });

/**
 * The signed-in user's in-app notifications: how many are unread, the latest
 * few, and marking them read. `userKey` keeps one person's list out of the
 * next one's cache when they sign in on the same browser.
 */
export function NotificationPopover({ userKey }: { userKey: string }) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const queryKey = ["in-app-notifications", userKey];
  const list = useQuery({
    queryKey,
    queryFn: ({ signal }) => apiFetch<InAppList>(`${PATH}?limit=10`, { signal }),
    refetchInterval: 2 * 60 * 1000,
  });
  const markRead = useMutation({
    mutationFn: (target: MarkReadInput) => apiFetch(PATH, { method: "PATCH", json: target }),
    onError: () => toast.error("That couldn't be marked as read. Try again."),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  const unread = list.data?.unread ?? 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
          className="relative"
        >
          <Bell aria-hidden />
          {unread > 0 && (
            <span
              aria-hidden
              className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-semibold text-primary-foreground tabular-nums"
            >
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Notifications"
        className="w-[min(22rem,calc(100vw-1.5rem))] gap-0 p-0"
      >
        <div className="flex h-11 items-center justify-between gap-2 border-b px-3">
          <p className="font-medium">Notifications</p>
          {unread > 0 && (
            <Button
              variant="ghost"
              size="xs"
              disabled={markRead.isPending}
              onClick={() => markRead.mutate({ all: true })}
            >
              Mark all as read
            </Button>
          )}
        </div>
        <div className="max-h-80 overflow-y-auto">
          {list.isPending ? (
            <div role="status" className="flex flex-col gap-3 p-3">
              <span className="sr-only">Loading…</span>
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-full" />
            </div>
          ) : list.data ? (
            list.data.data.length === 0 ? (
              <p className="px-3 py-8 text-center text-muted-foreground">No notifications yet.</p>
            ) : (
              <ul className="divide-y">
                {list.data.data.map((n) => (
                  <li key={n.id}>
                    <Link
                      href={n.link ?? "/"}
                      onClick={() => {
                        if (!n.readAt) markRead.mutate({ ids: [n.id] });
                        setOpen(false);
                      }}
                      className="flex gap-2.5 px-3 py-2.5 outline-none hover:bg-muted focus-visible:bg-muted"
                    >
                      <span
                        aria-hidden
                        className={`mt-1.5 size-2 shrink-0 rounded-full ${n.readAt ? "" : "bg-primary"}`}
                      />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className={n.readAt ? "" : "font-medium"}>
                          {!n.readAt && <span className="sr-only">Unread: </span>}
                          {n.title}
                        </span>
                        <span className="line-clamp-2 text-muted-foreground">{n.body}</span>
                        <time dateTime={n.createdAt} className="text-xs text-muted-foreground">
                          {when.format(new Date(n.createdAt))}
                        </time>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <div role="alert" className="flex flex-col items-center gap-2 px-3 py-6 text-center">
              <p className="text-muted-foreground">Your notifications couldn&apos;t be loaded.</p>
              <Button variant="outline" size="sm" onClick={() => void list.refetch()}>
                Try again
              </Button>
            </div>
          )}
        </div>
        <Link
          href="/settings/notifications"
          onClick={() => setOpen(false)}
          className="border-t px-3 py-2.5 text-center text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:bg-muted"
        >
          Notification settings
        </Link>
      </PopoverContent>
    </Popover>
  );
}
