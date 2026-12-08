"use client";

import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiFetch } from "@/lib/query";
import { TAGS_PER_CUSTOMER, TAG_MAX_LENGTH, normalizeTagName, type Tag } from "@/modules/crm";

/**
 * The customer's tags (FR-CRM-03). Adding a name not in the business's list
 * adds it to the list; each change is saved at once.
 */
export function CustomerTags({
  tenantId,
  customerId,
  initial,
  suggestions,
  canEdit,
}: {
  tenantId: string;
  customerId: string;
  initial: Tag[];
  /** The business's tags, offered while typing. */
  suggestions: Tag[];
  canEdit: boolean;
}) {
  const inputId = useId();
  const listId = useId();
  const [tags, setTags] = useState(initial);
  const [name, setName] = useState("");

  const save = useMutation({
    mutationFn: (names: string[]) =>
      apiFetch<{ data: Tag[] }>(`/api/v1/customers/${customerId}/tags`, {
        method: "PUT",
        headers: { "x-tenant-id": tenantId },
        json: { tags: names },
      }).then((r) => r.data),
    onSuccess: (saved) => setTags(saved),
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "The tags weren't saved."),
  });

  const has = (value: string) => tags.some((t) => t.name.toLowerCase() === value.toLowerCase());
  const add = () => {
    const value = normalizeTagName(name);
    if (!value) return;
    setName("");
    if (has(value)) return;
    save.mutate([...tags.map((t) => t.name), value]);
  };
  const full = tags.length >= TAGS_PER_CUSTOMER;

  return (
    <div className="flex flex-col gap-3">
      {tags.length === 0 ? (
        <p className="text-sm text-muted-foreground">No tags yet.</p>
      ) : (
        <ul className="flex flex-wrap gap-2" aria-label="Tags">
          {tags.map((tag) => (
            <li
              key={tag.id}
              className={`flex items-center gap-1 rounded-full border py-0.5 pl-3 text-sm ${canEdit ? "pr-1" : "pr-3"}`}
            >
              {tag.name}
              {canEdit && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 rounded-full px-2"
                  aria-label={`Remove tag ${tag.name}`}
                  disabled={save.isPending}
                  onClick={() =>
                    save.mutate(tags.filter((t) => t.id !== tag.id).map((t) => t.name))
                  }
                >
                  ×
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
          className="flex max-w-sm flex-col gap-2"
        >
          <Label htmlFor={inputId}>Add a tag</Label>
          <div className="flex gap-2">
            <Input
              id={inputId}
              list={listId}
              value={name}
              maxLength={TAG_MAX_LENGTH}
              disabled={full}
              placeholder={full ? `At most ${TAGS_PER_CUSTOMER} tags` : "e.g. VIP"}
              onChange={(e) => setName(e.target.value)}
            />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={save.isPending || full || !name.trim()}
            >
              Add
            </Button>
          </div>
          <datalist id={listId}>
            {suggestions
              .filter((s) => !has(s.name))
              .map((s) => (
                <option key={s.id} value={s.name} />
              ))}
          </datalist>
        </form>
      )}
    </div>
  );
}
