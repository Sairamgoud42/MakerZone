/**
 * Customer notes (Task 8.1, FR-CRM-02): what the team should know about a
 * customer, pinned ones first. Client-safe. The database
 * (create_customer_note, update_customer_note) checks every rule again.
 */
import { z } from "zod";

export const NOTE_MAX_LENGTH = 2000;

const body = z
  .string({ error: "Write the note." })
  .trim()
  .min(1, { error: "Write the note." })
  .max(NOTE_MAX_LENGTH, { error: `Keep the note under ${NOTE_MAX_LENGTH} characters.` });
const isPinned = z.boolean({ error: "Choose whether it's pinned." });

/** POST /api/v1/customers/{id}/notes. */
export const createNoteSchema = z
  .object({ body, isPinned: isPinned.optional().default(false) })
  .strict();
export type CreateNoteInput = z.infer<typeof createNoteSchema>;

/** PATCH /api/v1/customers/{id}/notes/{noteId}: the text, the pin, or both. */
export const updateNoteSchema = z
  .object({ body: body.optional(), isPinned: isPinned.optional() })
  .strict()
  .refine((v) => v.body !== undefined || v.isPinned !== undefined, {
    error: "Change the text or the pin.",
  });
export type UpdateNoteInput = z.infer<typeof updateNoteSchema>;

export interface CustomerNote {
  id: string;
  body: string;
  isPinned: boolean;
  /** Who wrote it, named as they were then; null when unknown. */
  authorName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Pinned first, then newest first. */
export function sortNotes<T extends Pick<CustomerNote, "isPinned" | "createdAt" | "id">>(
  notes: readonly T[],
): T[] {
  return [...notes].sort(
    (a, b) =>
      Number(b.isPinned) - Number(a.isPinned) ||
      Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
      b.id.localeCompare(a.id),
  );
}
