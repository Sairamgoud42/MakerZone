"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

import { deleteRoleAction } from "./actions";

/** Deletes a custom role nobody holds (Task 11.8). */
export function DeleteRole({ role }: { role: { id: string; name: string } }) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() => {
        if (!window.confirm(`Delete the role “${role.name}”?`)) return;
        startTransition(async () => {
          const result = await deleteRoleAction(role.id);
          if (result.ok) toast.success("Role deleted.");
          else toast.error(result.error.message);
        });
      }}
    >
      {pending ? "Deleting…" : "Delete"}
      <span className="sr-only"> {role.name}</span>
    </Button>
  );
}
