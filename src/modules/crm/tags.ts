/**
 * Customer tags (Task 8.1, FR-CRM-03): the business's labels ("VIP",
 * "Prefers mornings") and who carries them. Client-safe. Names are unique in
 * a business whatever their case; the database (set_customer_tags,
 * rename_tag) checks every rule again.
 */
import { z } from "zod";

export const TAG_MAX_LENGTH = 40;
export const TAGS_PER_CUSTOMER = 20;

/** Trimmed, inner spaces collapsed: as the database keeps it. */
export const normalizeTagName = (name: string) => name.trim().replace(/\s+/g, " ");

const tagName = z
  .string({ error: "Name the tag." })
  .transform(normalizeTagName)
  .pipe(
    z
      .string()
      .min(1, { error: "Name the tag." })
      .max(TAG_MAX_LENGTH, { error: `Keep tags under ${TAG_MAX_LENGTH} characters.` })
      .refine((v) => !/[\p{Cc},]/u.test(v), { error: "Leave commas out of tags." }),
  );

/** PUT /api/v1/customers/{id}/tags: the customer's tags, all of them. */
export const setCustomerTagsSchema = z
  .object({
    tags: z
      .array(tagName, { error: "List the tags." })
      .max(TAGS_PER_CUSTOMER, { error: `At most ${TAGS_PER_CUSTOMER} tags per customer.` })
      // The same name twice, whatever the case, counts once.
      .transform((names) =>
        names.filter(
          (name, i) => names.findIndex((n) => n.toLowerCase() === name.toLowerCase()) === i,
        ),
      ),
  })
  .strict();
export type SetCustomerTagsInput = z.infer<typeof setCustomerTagsSchema>;

/** PATCH /api/v1/tags/{id}. */
export const renameTagSchema = z.object({ name: tagName }).strict();
export type RenameTagInput = z.infer<typeof renameTagSchema>;

export interface Tag {
  id: string;
  name: string;
}

/** GET /api/v1/tags: with how many customers carry each. */
export interface TagWithCount extends Tag {
  customerCount: number;
}

/** By name, whatever the case. */
export const sortTags = <T extends Pick<Tag, "name">>(tags: readonly T[]): T[] =>
  [...tags].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
