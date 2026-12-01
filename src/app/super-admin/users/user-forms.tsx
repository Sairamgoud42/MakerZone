"use client";

import { useId, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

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
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/http/action-result";

import { addPlatformUserAction, resetMfaAction, updatePlatformUserAction } from "./actions";

const selectClass =
  "h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

type Role = "super_admin" | "support_admin";
export const ROLE_LABEL: Record<Role, string> = {
  super_admin: "Super Admin",
  support_admin: "Support Admin",
};

/** A button that opens a dialog with optional fields plus a required reason. */
function ReasonDialog({
  label,
  title,
  description,
  done,
  destructive = false,
  children,
  submit,
}: {
  label: string;
  title: string;
  description: string;
  done: string;
  destructive?: boolean;
  children?: ReactNode;
  submit: (reason: string) => Promise<ActionResult<unknown>>;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant={destructive ? "ghost" : "outline"}>
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              const result = await submit(reason);
              if (result.ok) {
                toast.success(done);
                setOpen(false);
                setReason("");
              } else {
                setError(result.error.issues?.[0]?.message ?? result.error.message);
              }
            });
          }}
        >
          {children}
          <label htmlFor={id} className="text-sm font-medium">
            Reason (kept in the audit log)
          </label>
          <Input
            id={id}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button
              type="submit"
              variant={destructive ? "destructive" : "default"}
              disabled={pending || reason.trim().length < 3}
            >
              {pending ? "Saving…" : label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AddPlatformUser() {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("support_admin");
  return (
    <ReasonDialog
      label="Add admin"
      title="Add a platform admin"
      description="They must have signed up already. They set up an authenticator the first time they open the admin portal."
      done="Admin added"
      submit={(reason) => addPlatformUserAction({ email, role, reason })}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        Email
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        Role
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
          className={selectClass}
        >
          <option value="support_admin">Support Admin: views everything, changes nothing</option>
          <option value="super_admin">Super Admin: full control</option>
        </select>
      </label>
    </ReasonDialog>
  );
}

export function ChangeRole({ userId, email, role }: { userId: string; email: string; role: Role }) {
  const next: Role = role === "super_admin" ? "support_admin" : "super_admin";
  return (
    <ReasonDialog
      label={`Make ${ROLE_LABEL[next]}`}
      title={`Make ${email} a ${ROLE_LABEL[next]}?`}
      description={
        next === "super_admin"
          ? "They get full control of the platform."
          : "They keep read access but can no longer change anything."
      }
      done="Role changed"
      submit={(reason) => updatePlatformUserAction(userId, { role: next, reason })}
    />
  );
}

export function SetActive({
  userId,
  email,
  active,
}: {
  userId: string;
  email: string;
  active: boolean;
}) {
  return (
    <ReasonDialog
      label={active ? "Deactivate" : "Reactivate"}
      destructive={active}
      title={active ? `Deactivate ${email}?` : `Reactivate ${email}?`}
      description={
        active
          ? "They lose access to the admin portal immediately. Their sign-in stays, for anything else."
          : "They get their previous role back."
      }
      done={active ? "Admin deactivated" : "Admin reactivated"}
      submit={(reason) => updatePlatformUserAction(userId, { isActive: !active, reason })}
    />
  );
}

export function ResetMfa({ userId, email }: { userId: string; email: string }) {
  return (
    <ReasonDialog
      label="Reset MFA"
      destructive
      title={`Reset ${email}'s authenticator?`}
      description="Use this when they lost their phone. Their authenticators are removed; they set up a new one at their next sign-in. Confirm who they are first."
      done="Authenticator reset"
      submit={(reason) => resetMfaAction(userId, { reason })}
    />
  );
}
