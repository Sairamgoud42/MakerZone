/**
 * Customers (FR-CORE-01, FR-CRM-01). One record per person per business,
 * shared by every module. Reads: RLS (core.customer.view) for one customer,
 * search_customers() for the list. Writes: create_customer /
 * update_customer / delete_customer, which check permission, plan limit and
 * duplicates, and audit.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import {
  type CreateCustomerInput,
  type CustomerSource,
  type Gender,
  type ListCustomersQuery,
  type UpdateCustomerInput,
} from "../validations";

type Client = SupabaseClient<Database>;

const issue = (path: string, message: string) => ({ path, message });

const ERRORS: DatabaseErrorOptions = {
  fields: {
    customers_full_name_length: issue("fullName", "Enter the customer's name."),
    customers_code_format: issue("code", "Use up to 20 letters, digits, /, _ or -."),
    customers_code_key: issue("code", "Another customer already has this code."),
    customers_phone_format: issue("phone", "Enter a valid phone number."),
    customers_phone_key: issue("phone", "Another customer already has this phone number."),
    customers_email_format: issue("email", "Enter a valid email address."),
    customers_email_key: issue("email", "Another customer already has this email address."),
    customers_gender_check: issue("gender", "Choose female, male or other."),
    customers_dob_range: issue("dob", "Enter a date of birth after 1900."),
    customers_anniversary_range: issue("anniversary", "Enter an anniversary after 1900."),
    customers_address_shape: issue("address", "Check the address."),
    customers_notes_length: issue("notes", "Use up to 2000 characters."),
  },
  codes: {
    "22023": (e) => new AppError("VALIDATION_FAILED", { message: e.message, cause: e }),
    "22007": (e) =>
      new AppError("VALIDATION_FAILED", { message: "Enter dates as YYYY-MM-DD.", cause: e }),
    "22008": (e) => new AppError("VALIDATION_FAILED", { message: "Enter a real date.", cause: e }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
    MZ016: (e) => {
      const limit = Number(/"limit"\s*:\s*(\d+)/.exec(e.details ?? "")?.[1]);
      return new AppError("QUOTA_EXCEEDED", {
        message: Number.isFinite(limit)
          ? `Your plan allows ${limit.toLocaleString("en-IN")} customers. Upgrade to add more.`
          : "Your plan's customer limit is reached. Upgrade to add more.",
        details: { metric: "customers", ...(Number.isFinite(limit) ? { limit } : {}) },
        cause: e,
      });
    },
    MZ017: (e) => duplicateError(e),
  },
};

const duplicateDetail = z.object({
  field: z.enum(["phone", "email"]),
  customer_id: z.string(),
  name: z.string(),
});

/** 409 naming the existing customer, so the form can offer to open them. */
function duplicateError(e: Parameters<typeof toAppErrorFromDatabase>[0]): AppError {
  let detail: z.infer<typeof duplicateDetail> | null = null;
  try {
    const parsed = duplicateDetail.safeParse(JSON.parse(e.details ?? ""));
    if (parsed.success) detail = parsed.data;
  } catch {
    // Not JSON: fall back to a generic message.
  }
  if (!detail) {
    return new AppError("CONFLICT", { message: "This customer already exists.", cause: e });
  }
  const what = detail.field === "phone" ? "phone number" : "email address";
  const message = `${detail.name} already has this ${what}.`;
  return new AppError("CONFLICT", {
    message,
    details: {
      issues: [issue(detail.field, message)],
      duplicate: { id: detail.customer_id, name: detail.name, field: detail.field },
    },
    cause: e,
  });
}

/** Also for functions that create a customer on the way (e.g. register_patient). */
export const customerError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

// ── Reads ──────────────────────────────────────────────────────────────────

export interface CustomerSummary {
  id: string;
  code: string | null;
  fullName: string;
  phone: string | null;
  email: string | null;
  createdAt: string;
  /** Their tags' names, when the caller may see tags (crm.note.view). */
  tags?: string[];
}

export interface CustomerPage {
  items: CustomerSummary[];
  total: number;
  page: number;
  pageSize: number;
}

const searchResultSchema = z.object({
  total: z.number(),
  items: z.array(
    z.object({
      id: z.string(),
      code: z.string().nullable(),
      full_name: z.string(),
      phone_e164: z.string().nullable(),
      email: z.string().nullable(),
      created_at: z.string(),
      tags: z.array(z.string()).optional(),
    }),
  ),
});

/** Name, phone, email or code; best matches first, newest first without a query. */
export async function searchCustomers(
  client: Client,
  tenantId: string,
  query: ListCustomersQuery,
): Promise<CustomerPage> {
  const { data, error } = await client.rpc("search_customers", {
    p_tenant_id: tenantId,
    p_query: query.q ?? undefined,
    p_limit: query.pageSize,
    p_offset: (query.page - 1) * query.pageSize,
    p_tag_id: query.tagId,
    p_group_id: query.groupId,
  });
  if (error) throw customerError(error);
  const parsed = searchResultSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("search_customers returned an unexpected shape"),
    });
  }
  return {
    items: parsed.data.items.map((c) => ({
      id: c.id,
      code: c.code,
      fullName: c.full_name,
      phone: c.phone_e164,
      email: c.email,
      createdAt: c.created_at,
      ...(c.tags && { tags: c.tags }),
    })),
    total: parsed.data.total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export interface Customer extends CustomerSummary {
  gender: Gender | null;
  dob: string | null;
  anniversary: string | null;
  address: Record<string, string>;
  notes: string | null;
  marketingConsent: boolean;
  consentAt: string | null;
  source: CustomerSource;
  updatedAt: string;
}

const COLUMNS =
  "id, code, full_name, phone_e164, email, gender, dob, anniversary, address, notes, marketing_consent, consent_at, source, created_at, updated_at";

/** NOT_FOUND for a missing, deleted or invisible customer. */
export async function getCustomer(
  client: Client,
  tenantId: string,
  customerId: string,
): Promise<Customer> {
  const { data, error } = await client
    .from("customers")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", customerId)
    .maybeSingle();
  if (error) throw customerError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Customer not found." });
  return {
    id: data.id,
    code: data.code,
    fullName: data.full_name,
    phone: data.phone_e164,
    email: data.email,
    gender: (data.gender as Gender | null) ?? null,
    dob: data.dob,
    anniversary: data.anniversary,
    address: (data.address ?? {}) as Record<string, string>,
    notes: data.notes,
    marketingConsent: data.marketing_consent,
    consentAt: data.consent_at,
    source: data.source as CustomerSource,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
  };
}

// ── Writes ─────────────────────────────────────────────────────────────────

/** Undefined keys are left out (PATCH semantics); null is kept (clears). */
function defined(map: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(map).filter(([, v]) => v !== undefined));
}

/** create_customer's p_data (without the source). */
export function customerColumns(input: Partial<CreateCustomerInput>): Record<string, unknown> {
  return defined({
    full_name: input.fullName,
    code: input.code,
    phone_e164: input.phone,
    email: input.email,
    gender: input.gender,
    dob: input.dob,
    anniversary: input.anniversary,
    address: input.address,
    notes: input.notes,
    marketing_consent: input.marketingConsent,
  });
}

/** Returns the new customer's id. 409 CONFLICT (with details.duplicate) for a duplicate phone/email. */
export async function createCustomer(
  client: Client,
  tenantId: string,
  input: CreateCustomerInput,
  source: CustomerSource = "manual",
): Promise<string> {
  const { data, error } = await client.rpc("create_customer", {
    p_tenant_id: tenantId,
    p_data: { ...customerColumns(input), source } as Json,
  });
  if (error) throw customerError(error);
  return data;
}

export async function updateCustomer(
  client: Client,
  customerId: string,
  input: UpdateCustomerInput,
): Promise<void> {
  const { error } = await client.rpc("update_customer", {
    p_customer_id: customerId,
    p_changes: customerColumns(input) as Json,
  });
  if (error) throw customerError(error);
}

export async function deleteCustomer(client: Client, customerId: string): Promise<void> {
  const { error } = await client.rpc("delete_customer", { p_customer_id: customerId });
  if (error) throw customerError(error);
}
