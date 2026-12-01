import type { Metadata } from "next";
import { CircleCheck, ShieldAlert } from "lucide-react";
import { Suspense } from "react";

import { listPlatformUsers } from "@/modules/saas/server";

import { dateTime } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";
import { AddPlatformUser, ChangeRole, ResetMfa, ROLE_LABEL, SetActive } from "./user-forms";

export const metadata: Metadata = { title: "Platform users" };

async function Users() {
  const ctx = await requireAdminPage();
  const users = await listPlatformUsers(ctx.client);
  const editable = ctx.role === "super_admin";

  return (
    <>
      {editable && (
        <div>
          <AddPlatformUser />
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr>
              {["Admin", "Role", "Two-step", "Last sign-in", ""].map((h, i) => (
                <th key={i} scope="col" className="px-4 py-2 font-medium">
                  {h || <span className="sr-only">Actions</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.userId} className={`border-t align-top ${u.isActive ? "" : "opacity-60"}`}>
                <td className="px-4 py-2">
                  {u.email ?? u.userId}
                  {u.isMe && <span className="text-muted-foreground"> (you)</span>}
                  <div className="text-xs text-muted-foreground">
                    {u.isActive
                      ? `Added ${dateTime.format(new Date(u.createdAt))}${u.addedByEmail ? ` by ${u.addedByEmail}` : ""}`
                      : `Deactivated ${u.deactivatedAt ? dateTime.format(new Date(u.deactivatedAt)) : ""}`}
                  </div>
                </td>
                <td className="px-4 py-2">{ROLE_LABEL[u.role]}</td>
                <td className="px-4 py-2">
                  {u.mfaEnrolled ? (
                    <span className="inline-flex items-center gap-1">
                      <CircleCheck
                        aria-hidden
                        className="size-4 text-emerald-600 dark:text-emerald-400"
                      />{" "}
                      Set up
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                      <ShieldAlert aria-hidden className="size-4" /> Not yet
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-muted-foreground tabular-nums">
                  {u.lastSignInAt ? dateTime.format(new Date(u.lastSignInAt)) : "Never"}
                </td>
                <td className="px-4 py-2">
                  {editable && !u.isMe && (
                    <div className="flex flex-wrap justify-end gap-1">
                      {u.isActive && (
                        <ChangeRole userId={u.userId} email={u.email ?? ""} role={u.role} />
                      )}
                      {u.isActive && u.mfaEnrolled && (
                        <ResetMfa userId={u.userId} email={u.email ?? ""} />
                      )}
                      <SetActive userId={u.userId} email={u.email ?? ""} active={u.isActive} />
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function PlatformUsersPage() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-10">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Platform users</h1>
        <p className="text-sm text-muted-foreground">
          The people who run MakerZone. Every admin must use two-step verification. You cannot
          change your own access, and the last Super Admin always stays.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Users />
      </Suspense>
    </div>
  );
}
