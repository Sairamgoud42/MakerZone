/**
 * Resources (Task 7.3): rooms, chairs and machines at a branch that a booking
 * can need. Client-safe. A service at a branch takes one of its linked
 * resources there; with none linked at that branch it needs none. The database
 * (create_resource, update_resource) checks every rule again.
 */
import { z } from "zod";

export const RESOURCE_TYPES = ["room", "chair", "machine", "other"] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

export const RESOURCE_TYPE_LABEL: Record<ResourceType, string> = {
  room: "Room",
  chair: "Chair",
  machine: "Machine",
  other: "Other",
};

const fields = {
  branchId: z.uuid({ error: "Choose a branch." }),
  name: z
    .string({ error: "Give it a name." })
    .trim()
    .min(1, { error: "Give it a name." })
    .max(100, { error: "Keep the name under 100 characters." }),
  type: z.enum(RESOURCE_TYPES, { error: "Choose room, chair, machine or other." }),
  isActive: z.boolean({ error: "Choose whether it's in use." }),
  /** The services that take this resource (replaces the list). */
  serviceIds: z
    .array(z.uuid({ error: "Choose a service." }), { error: "Choose the services." })
    .max(1000, { error: "At most 1000 services." })
    .refine((ids) => new Set(ids).size === ids.length, { error: "List each service once." }),
};

/** POST /api/v1/resources. */
export const resourceSchema = z
  .object({
    branchId: fields.branchId,
    name: fields.name,
    type: fields.type,
    isActive: fields.isActive.optional().default(true),
    serviceIds: fields.serviceIds.optional().default([]),
  })
  .strict();
export type ResourceInput = z.infer<typeof resourceSchema>;

/** PATCH /api/v1/resources/{id}: any field but the branch, which is set once. */
export const updateResourceSchema = z
  .object({
    name: fields.name.optional(),
    type: fields.type.optional(),
    isActive: fields.isActive.optional(),
    serviceIds: fields.serviceIds.optional(),
  })
  .strict();
export type UpdateResourceInput = z.infer<typeof updateResourceSchema>;

export interface Resource {
  id: string;
  branchId: string;
  name: string;
  type: ResourceType;
  isActive: boolean;
  /** The services that take it, sorted. */
  serviceIds: string[];
}

/** GET /api/v1/resources: one branch's, and optionally those not in use. */
export const listResourcesQuerySchema = z.object({
  branchId: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.uuid({ error: "Choose a branch." }).optional(),
  ),
  includeInactive: z
    .enum(["true", "false"], { error: "Use true or false." })
    .optional()
    .transform((v) => v === "true"),
});
export type ListResourcesQuery = Partial<z.infer<typeof listResourcesQuerySchema>>;

/**
 * What a booking for the service at the branch needs: null when no resource
 * there is linked to the service (it needs none), otherwise the ids of the
 * linked resources in use (one of them; empty: none can be booked now).
 */
export function resourcesForBooking(
  resources: readonly Resource[],
  serviceId: string,
  branchId: string,
): string[] | null {
  const linked = resources.filter(
    (r) => r.branchId === branchId && r.serviceIds.includes(serviceId),
  );
  if (linked.length === 0) return null;
  return linked.filter((r) => r.isActive).map((r) => r.id);
}
