/**
 * Customer groups (FR-CRM-05, Task 11.5): lists the team fills by hand
 * ("Brides 2027"). Tags describe a customer; a group is a list to work
 * through. Client-safe. The database checks every rule again.
 */
import { z } from "zod";

export const GROUP_NAME_MAX_LENGTH = 60;
/** Customers added or taken out in one call. */
export const GROUP_CHANGE_MAX = 500;

export interface CustomerGroup {
  id: string;
  name: string;
}

export interface CustomerGroupWithCount extends CustomerGroup {
  customerCount: number;
}

/** POST /api/v1/customer-groups, PATCH /api/v1/customer-groups/{id}. */
export const customerGroupSchema = z
  .object({
    name: z
      .string({ error: "Name the group." })
      .transform((v) => v.trim().replace(/\s+/g, " "))
      .pipe(
        z
          .string()
          .min(1, { error: "Name the group." })
          .max(GROUP_NAME_MAX_LENGTH, { error: `Use up to ${GROUP_NAME_MAX_LENGTH} characters.` }),
      ),
  })
  .strict();
export type CustomerGroupInput = z.infer<typeof customerGroupSchema>;

const customerIds = z.array(z.uuid({ error: "Choose a customer." })).default([]);

/** POST /api/v1/customer-groups/{id}/members. */
export const groupMembersSchema = z
  .object({ add: customerIds, remove: customerIds })
  .strict()
  .refine((v) => v.add.length + v.remove.length > 0, { error: "Choose a customer." })
  .refine((v) => v.add.length + v.remove.length <= GROUP_CHANGE_MAX, {
    error: `Change at most ${GROUP_CHANGE_MAX} customers at a time.`,
  })
  .refine((v) => !v.add.some((id) => v.remove.includes(id)), {
    error: "A customer can't be both added and taken out.",
  });
export type GroupMembersInput = z.input<typeof groupMembersSchema>;
