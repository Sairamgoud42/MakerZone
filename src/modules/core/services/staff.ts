/**
 * Staff profiles (FR-CORE-02). Reads go through RLS: everyone with
 * core.staff.view scope 'all' sees every profile; scope 'own' sees only their
 * own. Writes go through create_staff / update_staff, which check permission
 * and branch scope, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type { CreateStaffInput, ListStaffQuery, UpdateStaffInput } from "../staff";

type Client = SupabaseClient<Database>;

const issue = (path: string, message: string) => ({ path, message });

const ERRORS: DatabaseErrorOptions = {
  fields: {
    staff_display_name_length: issue("displayName", "Enter the name shown to customers."),
    staff_phone_format: issue("phone", "Enter a valid phone number."),
    staff_email_format: issue("email", "Enter a valid email address."),
    staff_designation_length: issue("designation", "Use up to 60 characters."),
    staff_colour_format: issue("colour", "Use a colour like #7c3aed."),
    staff_tenant_user_key: issue("tenantUserId", "This team member already has a staff profile."),
  },
  codes: {
    "22023": (e) => {
      const path = /branch/.test(e.message)
        ? "branchIds"
        : /member/.test(e.message)
          ? "tenantUserId"
          : null;
      const message = e.message.charAt(0).toUpperCase() + e.message.slice(1) + ".";
      return new AppError("VALIDATION_FAILED", {
        message,
        ...(path ? { details: { issues: [issue(path, message)] } } : {}),
        cause: e,
      });
    },
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: /own branches/.test(e.message)
          ? "You can only manage staff of your own branches."
          : undefined,
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};

const staffError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

export interface StaffMember {
  id: string;
  displayName: string;
  phone: string | null;
  email: string | null;
  designation: string | null;
  colour: string | null;
  isBookable: boolean;
  isActive: boolean;
  /** The linked login (tenant_users.id), if any. */
  tenantUserId: string | null;
  branchIds: string[];
  createdAt: string;
  updatedAt: string;
}

const COLUMNS =
  "id, display_name, phone_e164, email, designation, colour, is_bookable, is_active, tenant_user_id, created_at, updated_at, staff_branches(branch_id)";

interface Row {
  id: string;
  display_name: string;
  phone_e164: string | null;
  email: string | null;
  designation: string | null;
  colour: string | null;
  is_bookable: boolean;
  is_active: boolean;
  tenant_user_id: string | null;
  created_at: string;
  updated_at: string;
  staff_branches: { branch_id: string }[] | null;
}

function toStaff(row: Row): StaffMember {
  return {
    id: row.id,
    displayName: row.display_name,
    phone: row.phone_e164,
    email: row.email,
    designation: row.designation,
    colour: row.colour,
    isBookable: row.is_bookable,
    isActive: row.is_active,
    tenantUserId: row.tenant_user_id,
    branchIds: (row.staff_branches ?? []).map((b) => b.branch_id).sort(),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Active staff by name (all with includeInactive), optionally working at one branch. */
export async function listStaff(
  client: Client,
  tenantId: string,
  query: ListStaffQuery,
): Promise<StaffMember[]> {
  let request = client
    .from("staff")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .order("is_active", { ascending: false })
    .order("display_name");
  if (!query.includeInactive) request = request.eq("is_active", true);
  const { data, error } = await request;
  if (error) throw staffError(error);
  const staff = ((data ?? []) as unknown as Row[]).map(toStaff);
  return query.branchId ? staff.filter((s) => s.branchIds.includes(query.branchId!)) : staff;
}

/** NOT_FOUND for a missing or invisible profile. */
export async function getStaff(client: Client, tenantId: string, id: string): Promise<StaffMember> {
  const { data, error } = await client
    .from("staff")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw staffError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Staff member not found." });
  return toStaff(data as unknown as Row);
}

/** Undefined keys are left out (PATCH semantics); null is kept (clears). */
function toColumns(input: Partial<UpdateStaffInput>): Record<string, unknown> {
  const columns: Record<string, unknown> = {
    display_name: input.displayName,
    branch_ids: input.branchIds,
    phone_e164: input.phone,
    email: input.email,
    designation: input.designation,
    colour: input.colour,
    is_bookable: input.isBookable,
    tenant_user_id: input.tenantUserId,
    is_active: input.isActive,
  };
  return Object.fromEntries(Object.entries(columns).filter(([, v]) => v !== undefined));
}

/** Returns the new profile's id. */
export async function createStaff(
  client: Client,
  tenantId: string,
  input: CreateStaffInput,
): Promise<string> {
  const { data, error } = await client.rpc("create_staff", {
    p_tenant_id: tenantId,
    p_data: toColumns(input) as Json,
  });
  if (error) throw staffError(error);
  return data;
}

export async function updateStaff(
  client: Client,
  staffId: string,
  input: UpdateStaffInput,
): Promise<void> {
  const { error } = await client.rpc("update_staff", {
    p_staff_id: staffId,
    p_changes: toColumns(input) as Json,
  });
  if (error) throw staffError(error);
}
