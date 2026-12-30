import type { Metadata } from "next";
import { CircleCheck, ShieldAlert } from "lucide-react";
import { Suspense } from "react";

import { StatusBadge } from "@/components/shared/status-badge";
import { PageHeader } from "@/components/shared/page-header";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { listPlatformUsers } from "@/modules/saas/server";

import { dateTime } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";
import { ROLE_LABEL } from "../_lib/labels";
import { AddPlatformUser, ChangeRole, ResetMfa, SetActive } from "./user-forms";

export const metadata: Metadata = { title: "Platform users" };

async function AdminActions() {
  const ctx = await requireAdminPage();
  return ctx.role === "super_admin" ? <AddPlatformUser /> : null;
}

async function Users() {
  const ctx = await requireAdminPage();
  const users = await listPlatformUsers(ctx.client);
  const editable = ctx.role === "super_admin";

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            {["Admin", "Role", "Two-step", "Last sign-in", ""].map((h, i) => (
              <TableHead key={i} scope="col">
                {h || <span className="sr-only">Actions</span>}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.map((u) => (
            <TableRow
              key={u.userId}
              className={`[&>td]:align-top ${u.isActive ? "" : "text-muted-foreground"}`}
            >
              <TableCell>
                {u.email ?? u.userId}
                {u.isMe && <span className="text-muted-foreground"> (you)</span>}
                <div className="text-xs text-muted-foreground">
                  {u.isActive
                    ? `Added ${dateTime.format(new Date(u.createdAt))}${u.addedByEmail ? ` by ${u.addedByEmail}` : ""}`
                    : `Deactivated ${u.deactivatedAt ? dateTime.format(new Date(u.deactivatedAt)) : ""}`}
                </div>
              </TableCell>
              <TableCell>
                <StatusBadge tone={u.role === "super_admin" ? "brand" : "neutral"}>
                  {ROLE_LABEL[u.role]}
                </StatusBadge>
              </TableCell>
              <TableCell>
                {u.mfaEnrolled ? (
                  <StatusBadge tone="success" icon={CircleCheck}>
                    Set up
                  </StatusBadge>
                ) : (
                  <StatusBadge tone="warning" icon={ShieldAlert}>
                    Not yet
                  </StatusBadge>
                )}
              </TableCell>
              <TableCell className="text-muted-foreground tabular-nums">
                {u.lastSignInAt ? dateTime.format(new Date(u.lastSignInAt)) : "Never"}
              </TableCell>
              <TableCell>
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
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

export default function PlatformUsersPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Platform users"
        description={
          <>
            The people who run MakerZone. Every admin must use two-step verification. You cannot
            change your own access, and the last Super Admin always stays.
          </>
        }
        actions={
          <Suspense>
            <AdminActions />
          </Suspense>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <Users />
      </Suspense>
    </PageContainer>
  );
}
