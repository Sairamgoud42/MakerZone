/**
 * Branch management (FR-BA-04). Reads go through RLS (members of the business);
 * writes through create_branch / update_branch, which check permission, branch
 * scope, the plan's branch limit and the default-branch rules, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type { CreateBranchInput, UpdateBranchInput, WorkingHours } from "../branch-validations";

type Client = SupabaseClient<Database>;
type BranchRow = Database["public"]["Tables"]["tenant_branches"]["Row"];

export interface Branch {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  address: Record<string, string>;
  gstin: string | null;
  stateCode: string | null;
  timezone: string | null;
  phone: string | null;
  email: string | null;
  workingHours: WorkingHours;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

const COLUMNS =
  "id, tenant_id, name, code, address, gstin, state_code, timezone, phone, email, working_hours, is_default, is_active, created_at, updated_at";

function toBranch(row: Omit<BranchRow, "created_by" | "updated_by">): Branch {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    code: row.code,
    address: row.address as Record<string, string>,
    gstin: row.gstin,
    stateCode: row.state_code,
    timezone: row.timezone,
    phone: row.phone,
    email: row.email,
    workingHours: row.working_hours as WorkingHours,
    isDefault: row.is_default,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const issue = (path: string, message: string) => ({ path, message });

/** Constraint names and SQLSTATEs from the tables and the branch functions. */
const BRANCH_ERRORS: DatabaseErrorOptions = {
  fields: {
    tenant_branches_tenant_id_code_key: issue("code", "Another branch already uses this code."),
    tenant_branches_name_length: issue("name", "Enter a name of up to 100 characters."),
    tenant_branches_code_format: issue("code", "Use up to 10 letters, digits or hyphens."),
    tenant_branches_gstin_format: issue("gstin", "Enter a valid 15-character GSTIN."),
    tenant_branches_state_code_format: issue("stateCode", "Use the 2-digit GST state code."),
    tenant_branches_gstin_matches_state: issue(
      "stateCode",
      "The state code must match the GSTIN's first 2 digits.",
    ),
    tenant_branches_timezone_valid: issue("timezone", "Choose a valid time zone."),
    tenant_branches_phone_format: issue("phone", "Enter a valid phone number."),
    tenant_branches_email_format: issue("email", "Enter a valid email address."),
  },
  codes: {
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: e.message, cause: e }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    MZ011: () =>
      new AppError("VALIDATION_FAILED", {
        message: "To change the default branch, make another branch the default.",
        details: { issues: [issue("isDefault", "Make another branch the default instead.")] },
      }),
    MZ012: (e) => {
      const limit = Number(/"limit"\s*:\s*(\d+)/.exec(e.details ?? "")?.[1]);
      return new AppError("QUOTA_EXCEEDED", {
        message: Number.isFinite(limit)
          ? `Your plan allows ${limit} active ${limit === 1 ? "branch" : "branches"}. Upgrade to add more.`
          : "Your plan's branch limit is reached. Upgrade to add more.",
        details: { metric: "branches", ...(Number.isFinite(limit) ? { limit } : {}) },
      });
    },
    MZ013: (e) =>
      new AppError("CONFLICT", {
        message: e.message.startsWith("an inactive")
          ? "An inactive branch cannot be the default. Activate it first."
          : "The default branch must stay active. Make another branch the default first.",
      }),
  },
};

const branchError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, BRANCH_ERRORS);

/** camelCase input → the snake_case keys the functions take; undefined keys are left out. */
function toDatabaseFields(input: Partial<CreateBranchInput> & Partial<UpdateBranchInput>): Json {
  const map = {
    name: input.name,
    code: input.code,
    address: input.address,
    gstin: input.gstin,
    state_code: input.stateCode,
    timezone: input.timezone,
    phone: input.phone,
    email: input.email,
    working_hours: input.workingHours,
    is_active: input.isActive,
    is_default: input.isDefault,
  };
  return Object.fromEntries(Object.entries(map).filter(([, v]) => v !== undefined)) as Json;
}

export async function listBranches(
  client: Client,
  tenantId: string,
  { includeInactive = false }: { includeInactive?: boolean } = {},
): Promise<Branch[]> {
  let query = client.from("tenant_branches").select(COLUMNS).eq("tenant_id", tenantId);
  if (!includeInactive) query = query.eq("is_active", true);
  const { data, error } = await query
    .order("is_default", { ascending: false })
    .order("name")
    .limit(500);
  if (error) throw branchError(error);
  return data.map(toBranch);
}

/** A branch of any business the caller belongs to (RLS), or NOT_FOUND. */
export async function getBranch(client: Client, branchId: string): Promise<Branch> {
  const { data, error } = await client
    .from("tenant_branches")
    .select(COLUMNS)
    .eq("id", branchId)
    .maybeSingle();
  if (error) throw branchError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Branch not found." });
  return toBranch(data);
}

export async function createBranch(
  client: Client,
  tenantId: string,
  input: CreateBranchInput,
): Promise<Branch> {
  const { data, error } = await client.rpc("create_branch", {
    p_tenant_id: tenantId,
    p_branch: toDatabaseFields(input),
  });
  if (error) throw branchError(error);
  return getBranch(client, data);
}

export async function updateBranch(
  client: Client,
  branchId: string,
  input: UpdateBranchInput,
): Promise<Branch> {
  const { error } = await client.rpc("update_branch", {
    p_branch_id: branchId,
    p_changes: toDatabaseFields(input),
  });
  if (error) {
    if (error.code === "P0002") throw new AppError("NOT_FOUND", { message: "Branch not found." });
    throw branchError(error);
  }
  return getBranch(client, branchId);
}
