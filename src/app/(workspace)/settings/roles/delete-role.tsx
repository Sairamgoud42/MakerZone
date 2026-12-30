"use client";

import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";

import { deleteRoleAction } from "./actions";

/** Deletes a custom role nobody holds (Task 11.8). */
export function DeleteRole({ role }: { role: { id: string; name: string } }) {
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" size="sm">
          Delete<span className="sr-only"> {role.name}</span>
        </Button>
      }
      title={`Delete the role “${role.name}”?`}
      description="Only a role nobody holds can be deleted."
      confirmLabel="Delete"
      onConfirm={async () => {
        const result = await deleteRoleAction(role.id);
        if (result.ok) toast.success("Role deleted.");
        else toast.error(result.error.message);
      }}
    />
  );
}
