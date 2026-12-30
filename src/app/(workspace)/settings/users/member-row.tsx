"use client";

import { ShieldCheck } from "lucide-react";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { TableCell, TableRow } from "@/components/ui/table";

import { setMemberStatusAction } from "./actions";

export interface MemberRowData {
  id: string;
  name: string;
  email: string | null;
  roles: string;
  branches: string;
  lastSignIn: string;
  /** Uses an authenticator app (Task 11.9); null when not known. */
  twoStep: boolean | null;
  status: "active" | "suspended";
  isOwner: boolean;
  isSelf: boolean;
}

export function MemberRow({
  member,
  canChangeStatus,
  canReactivate,
  editAccess,
}: {
  member: MemberRowData;
  canChangeStatus: boolean;
  /** False at the plan's user limit. */
  canReactivate: boolean;
  /** The edit-access dialog, when the viewer may change this member's access. */
  editAccess?: ReactNode;
}) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const suspended = member.status === "suspended";

  const change = (status: "active" | "suspended") =>
    startTransition(async () => {
      const result = await setMemberStatusAction(member.id, status);
      setOpen(false);
      if (result.ok) {
        toast.success(
          status === "active"
            ? `${member.name} can sign in again.`
            : `${member.name} was deactivated.`,
        );
      } else {
        toast.error(result.error.message);
      }
    });

  return (
    <TableRow className={suspended ? "text-muted-foreground" : undefined}>
      <TableCell>
        <span className="font-medium">{member.name}</span>
        {member.isSelf && <span className="text-muted-foreground"> (you)</span>}
        {member.email && (
          <span className="block text-xs text-muted-foreground">{member.email}</span>
        )}
      </TableCell>
      <TableCell className="min-w-28">{member.isOwner ? "Owner" : member.roles}</TableCell>
      <TableCell className="min-w-32">{member.branches}</TableCell>
      <TableCell>{member.lastSignIn}</TableCell>
      <TableCell>
        {member.twoStep === null ? (
          "—"
        ) : member.twoStep ? (
          <StatusBadge tone="success" icon={ShieldCheck}>
            On
          </StatusBadge>
        ) : (
          <StatusBadge tone="neutral">Off</StatusBadge>
        )}
      </TableCell>
      <TableCell className="text-right">
        <div className="flex items-center justify-end gap-3">
          {editAccess}
          {suspended && <StatusBadge tone="neutral">Deactivated</StatusBadge>}
          {canChangeStatus &&
            (suspended ? (
              <Button
                variant="outline"
                size="sm"
                disabled={pending || !canReactivate}
                title={canReactivate ? undefined : "Your plan's user limit is reached."}
                onClick={() => change("active")}
              >
                Reactivate
              </Button>
            ) : (
              <Dialog open={open} onOpenChange={setOpen}>
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm" disabled={pending}>
                    Deactivate
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Deactivate {member.name}?</DialogTitle>
                    <DialogDescription>
                      They lose access to this business straight away. Their roles and branches are
                      kept, so you can reactivate them later.
                    </DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button variant="ghost">Cancel</Button>
                    </DialogClose>
                    <Button
                      variant="destructive"
                      disabled={pending}
                      onClick={() => change("suspended")}
                    >
                      Deactivate
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            ))}
        </div>
      </TableCell>
    </TableRow>
  );
}
