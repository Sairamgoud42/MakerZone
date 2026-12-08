"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { Label } from "@/components/ui/label";
import { apiFetch } from "@/lib/query";
import { NOTE_MAX_LENGTH, sortNotes, type CustomerNote } from "@/modules/crm";

const TEXTAREA =
  "w-full rounded-md border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const when = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone }).format(
    new Date(iso),
  );

const message = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/** Notes about the customer (FR-CRM-02): pinned first, then newest first. */
export function CustomerNotes({
  tenantId,
  customerId,
  initial,
  timeZone,
  canCreate,
  canUpdate,
  canDelete,
}: {
  tenantId: string;
  customerId: string;
  initial: CustomerNote[];
  timeZone: string;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["customer-notes", customerId];
  const base = `/api/v1/customers/${customerId}/notes`;
  const headers = { "x-tenant-id": tenantId };
  const textId = useId();
  const [body, setBody] = useState("");
  const [pinned, setPinned] = useState(false);

  const notes = useQuery({
    queryKey,
    queryFn: () => apiFetch<{ data: CustomerNote[] }>(base, { headers }).then((r) => r.data),
    initialData: initial,
  });
  const put = (note: CustomerNote) =>
    queryClient.setQueryData<CustomerNote[]>(queryKey, (list = []) =>
      sortNotes([note, ...list.filter((n) => n.id !== note.id)]),
    );

  const add = useMutation({
    mutationFn: () =>
      apiFetch<CustomerNote>(base, {
        method: "POST",
        headers,
        json: { body, isPinned: pinned },
      }),
    onSuccess: (note) => {
      put(note);
      setBody("");
      setPinned(false);
      toast.success("Note added.");
    },
    onError: (error) => toast.error(message(error, "The note wasn't added.")),
  });

  return (
    <div className="flex flex-col gap-4">
      {canCreate && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (body.trim()) add.mutate();
          }}
          className="flex flex-col gap-2"
        >
          <Label htmlFor={textId}>New note</Label>
          <textarea
            id={textId}
            rows={3}
            maxLength={NOTE_MAX_LENGTH}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Allergies, preferences, anything the team should know"
            className={TEXTAREA}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => setPinned(e.target.checked)}
              />
              Pin to the top
            </label>
            <Button type="submit" size="sm" disabled={add.isPending || !body.trim()}>
              {add.isPending ? "Adding…" : "Add note"}
            </Button>
          </div>
        </form>
      )}

      {notes.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No notes yet.</p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Notes">
          {notes.data.map((note) => (
            <NoteItem
              key={note.id}
              note={note}
              timeZone={timeZone}
              path={`${base}/${note.id}`}
              headers={headers}
              canUpdate={canUpdate}
              canDelete={canDelete}
              onChanged={put}
              onDeleted={() =>
                queryClient.setQueryData<CustomerNote[]>(queryKey, (list = []) =>
                  list.filter((n) => n.id !== note.id),
                )
              }
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function NoteItem({
  note,
  timeZone,
  path,
  headers,
  canUpdate,
  canDelete,
  onChanged,
  onDeleted,
}: {
  note: CustomerNote;
  timeZone: string;
  path: string;
  headers: Record<string, string>;
  canUpdate: boolean;
  canDelete: boolean;
  onChanged: (note: CustomerNote) => void;
  onDeleted: () => void;
}) {
  const textId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.body);
  const [confirming, setConfirming] = useState(false);

  const change = useMutation({
    mutationFn: (changes: { body?: string; isPinned?: boolean }) =>
      apiFetch<CustomerNote>(path, { method: "PATCH", headers, json: changes }),
    onSuccess: (changed) => {
      onChanged(changed);
      setEditing(false);
    },
    onError: (error) => toast.error(message(error, "The note wasn't changed.")),
  });
  const remove = useMutation({
    mutationFn: () => apiFetch<void>(path, { method: "DELETE", headers }),
    onSuccess: () => {
      setConfirming(false);
      onDeleted();
      toast.success("Note deleted.");
    },
    onError: (error) => toast.error(message(error, "The note wasn't deleted.")),
  });

  return (
    <li className="flex flex-col gap-2 rounded-lg border p-3">
      {note.isPinned && (
        <span className="w-fit rounded-full border px-2 py-0.5 text-xs font-medium">Pinned</span>
      )}
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) change.mutate({ body: draft });
          }}
          className="flex flex-col gap-2"
        >
          <Label htmlFor={textId} className="sr-only">
            Note
          </Label>
          <textarea
            id={textId}
            rows={3}
            maxLength={NOTE_MAX_LENGTH}
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            className={TEXTAREA}
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(note.body);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={change.isPending || !draft.trim()}>
              {change.isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-sm whitespace-pre-wrap">{note.body}</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {note.authorName ? `${note.authorName} · ` : ""}
          <time dateTime={note.createdAt}>{when(note.createdAt, timeZone)}</time>
        </p>
        {!editing && (canUpdate || canDelete) && (
          <div className="flex gap-1">
            {canUpdate && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDraft(note.body);
                    setEditing(true);
                  }}
                >
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={change.isPending}
                  onClick={() => change.mutate({ isPinned: !note.isPinned })}
                >
                  {note.isPinned ? "Unpin" : "Pin"}
                </Button>
              </>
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
                    <DialogTitle>Delete this note?</DialogTitle>
                    <DialogDescription>It is removed for everyone.</DialogDescription>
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
      </div>
    </li>
  );
}
