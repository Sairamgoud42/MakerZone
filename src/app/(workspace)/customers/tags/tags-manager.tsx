"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useId, useState } from "react";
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
import { Label } from "@/components/ui/label";
import { apiFetch } from "@/lib/query";
import { TAG_MAX_LENGTH, sortTags, type Tag, type TagWithCount } from "@/modules/crm";

const customers = (n: number) =>
  `${n.toLocaleString("en-IN")} ${n === 1 ? "customer" : "customers"}`;

/** The business's tags: how many customers carry each; rename and delete. */
export function TagsManager({
  tenantId,
  initial,
  canRename,
  canDelete,
}: {
  tenantId: string;
  initial: TagWithCount[];
  canRename: boolean;
  canDelete: boolean;
}) {
  const [tags, setTags] = useState(initial);

  if (tags.length === 0) {
    return (
      <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
        No tags yet. Open a customer and add one, such as &ldquo;VIP&rdquo;.
      </p>
    );
  }
  return (
    <ul className="flex flex-col divide-y rounded-lg border" aria-label="Tags">
      {tags.map((tag) => (
        <TagRow
          key={tag.id}
          tag={tag}
          tenantId={tenantId}
          canRename={canRename}
          canDelete={canDelete}
          onRenamed={(renamed) =>
            setTags((list) =>
              sortTags(list.map((t) => (t.id === renamed.id ? { ...t, name: renamed.name } : t))),
            )
          }
          onDeleted={() => setTags((list) => list.filter((t) => t.id !== tag.id))}
        />
      ))}
    </ul>
  );
}

function TagRow({
  tag,
  tenantId,
  canRename,
  canDelete,
  onRenamed,
  onDeleted,
}: {
  tag: TagWithCount;
  tenantId: string;
  canRename: boolean;
  canDelete: boolean;
  onRenamed: (tag: Tag) => void;
  onDeleted: () => void;
}) {
  const inputId = useId();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(tag.name);
  const [confirming, setConfirming] = useState(false);
  const headers = { "x-tenant-id": tenantId };

  const rename = useMutation({
    mutationFn: () =>
      apiFetch<Tag>(`/api/v1/tags/${tag.id}`, { method: "PATCH", headers, json: { name } }),
    onSuccess: (renamed) => {
      onRenamed(renamed);
      setEditing(false);
      toast.success("Tag renamed.");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "The tag wasn't renamed."),
  });
  const remove = useMutation({
    mutationFn: () => apiFetch<void>(`/api/v1/tags/${tag.id}`, { method: "DELETE", headers }),
    onSuccess: () => {
      setConfirming(false);
      onDeleted();
      toast.success("Tag deleted.");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "The tag wasn't deleted."),
  });

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) rename.mutate();
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <Label htmlFor={inputId} className="sr-only">
            New name for {tag.name}
          </Label>
          <Input
            id={inputId}
            value={name}
            maxLength={TAG_MAX_LENGTH}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            className="w-56"
          />
          <Button type="submit" size="sm" disabled={rename.isPending || !name.trim()}>
            {rename.isPending ? "Saving…" : "Save"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setName(tag.name);
              setEditing(false);
            }}
          >
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-col">
          <span className="font-medium">{tag.name}</span>
          <Link
            href={`/customers?tag=${tag.id}`}
            className="text-xs text-muted-foreground underline-offset-4 hover:underline"
          >
            {customers(tag.customerCount)}
          </Link>
        </div>
      )}
      {!editing && (canRename || canDelete) && (
        <div className="flex gap-1">
          {canRename && (
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              Rename
            </Button>
          )}
          {canDelete && (
            <Dialog open={confirming} onOpenChange={setConfirming}>
              <DialogTrigger asChild>
                <Button variant="ghost" size="sm">
                  Delete
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Delete the tag &ldquo;{tag.name}&rdquo;?</DialogTitle>
                  <DialogDescription>
                    It comes off {customers(tag.customerCount)}. The customers themselves stay.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button variant="ghost">Cancel</Button>
                  </DialogClose>
                  <Button
                    variant="destructive"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate()}
                  >
                    {remove.isPending ? "Deleting…" : "Delete"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </div>
      )}
    </li>
  );
}
