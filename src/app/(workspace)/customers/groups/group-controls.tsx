"use client";

import { useId, useState, useTransition } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { GROUP_NAME_MAX_LENGTH, type CustomerGroup } from "@/modules/crm";

import {
  changeGroupMembersAction,
  createGroupAction,
  deleteGroupAction,
  renameGroupAction,
} from "./actions";

/** Names a new group (then opens it), or renames one. */
export function GroupNameForm({ group = null }: { group?: CustomerGroup | null }) {
  const id = useId();
  const [name, setName] = useState(group?.name ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          setProblem(null);
          const result = group
            ? await renameGroupAction(group.id, { name })
            : await createGroupAction({ name });
          if (!result.ok) setProblem(result.error.issues?.[0]?.message ?? result.error.message);
          else if (group) toast.success("Group renamed.");
        });
      }}
      className="flex flex-col gap-1.5"
    >
      <Label htmlFor={id}>{group ? "Group name" : "New group"}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          value={name}
          maxLength={GROUP_NAME_MAX_LENGTH}
          placeholder="Brides 2027"
          aria-invalid={problem ? true : undefined}
          onChange={(e) => setName(e.target.value)}
          className="w-64"
        />
        <Button
          type="submit"
          variant="outline"
          disabled={pending || !name.trim() || name === group?.name}
        >
          {pending ? "Saving…" : group ? "Rename" : "Add group"}
        </Button>
      </div>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </form>
  );
}

export function DeleteGroup({ group }: { group: CustomerGroup }) {
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" size="sm">
          Delete group
        </Button>
      }
      title={`Delete the group “${group.name}”?`}
      description="Its customers stay."
      confirmLabel="Delete"
      onConfirm={async () => {
        const result = await deleteGroupAction(group.id);
        if (!result.ok) toast.error(result.error.message);
      }}
    />
  );
}

/** Puts one customer in a group, or takes them out. */
export function MemberButton({
  groupId,
  customer,
  action,
}: {
  groupId: string;
  customer: { id: string; name: string };
  action: "add" | "remove";
}) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      size="sm"
      variant={action === "add" ? "outline" : "ghost"}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await changeGroupMembersAction(groupId, { [action]: [customer.id] });
          if (!result.ok) toast.error(result.error.message);
        })
      }
    >
      {action === "add" ? "Add" : "Remove"}
      <span className="sr-only"> {customer.name}</span>
    </Button>
  );
}

/** The groups a customer is in, on their page. */
export function CustomerGroups({
  customerId,
  groups,
  all,
  canChange,
}: {
  customerId: string;
  groups: CustomerGroup[];
  all: CustomerGroup[];
  canChange: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const others = all.filter((g) => !groups.some((mine) => mine.id === g.id));
  const change = (groupId: string, action: "add" | "remove") =>
    startTransition(async () => {
      const result = await changeGroupMembersAction(groupId, { [action]: [customerId] });
      if (!result.ok) toast.error(result.error.message);
    });

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {groups.length === 0 && <span className="text-muted-foreground">In no groups.</span>}
      {groups.map((g) => (
        <span key={g.id} className="flex items-center gap-1 rounded-full bg-muted px-3 py-1">
          {g.name}
          {canChange && (
            <button
              type="button"
              disabled={pending}
              aria-label={`Take out of ${g.name}`}
              onClick={() => change(g.id, "remove")}
              className="text-muted-foreground hover:text-foreground"
            >
              ×
            </button>
          )}
        </span>
      ))}
      {canChange && others.length > 0 && (
        <NativeSelect
          aria-label="Add to a group"
          value=""
          disabled={pending}
          onChange={(e) => e.target.value && change(e.target.value, "add")}
        >
          <NativeSelectOption value="">Add to a group…</NativeSelectOption>
          {others.map((g) => (
            <NativeSelectOption key={g.id} value={g.id}>
              {g.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
    </div>
  );
}
