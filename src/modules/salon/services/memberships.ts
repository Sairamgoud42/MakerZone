/**
 * Memberships (Task 11.2). What is sold is read through RLS
 * (core.service.view) and written only by create_membership /
 * update_membership / delete_membership (core.service.*, all branches, the
 * Salon module; audited). What a customer holds comes from
 * list_customer_memberships (core.customer.view), which works out its state.
 * Selling and using go through the bill: create_invoice and record_payments.
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { toAppErrorFromDatabase, type DatabaseErrorOptions } from "@/lib/supabase/errors";
import type { Database, Json } from "@/types/database";

import type {
  CustomerMembership,
  ListMembershipsQuery,
  Membership,
  MembershipInput,
  UpdateMembershipInput,
} from "../memberships";

type Client = SupabaseClient<Database>;

const sentence = (message: string) =>
  `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? "" : "."}`;

const FIELDS: Record<string, string> = {
  kind: "kind",
  name: "name",
  description: "description",
  price: "price",
  credit: "credit",
  validity_days: "validityDays",
  sac_code: "sacCode",
  services: "services",
};

const ERRORS: DatabaseErrorOptions = {
  fields: {
    memberships_name_key: {
      path: "name",
      message: "There is already a membership with this name.",
    },
  },
  codes: {
    // "price: enter a price…" → the field, and the rest as a sentence.
    "22023": (e) => {
      const [, key, text] = /^(?:([a-z_]+): )?(.*)$/.exec(e.message)!;
      const path = key ? FIELDS[key] : undefined;
      const message = sentence(path ? text : e.message);
      return new AppError("VALIDATION_FAILED", {
        message,
        ...(path ? { details: { issues: [{ path, message }] } } : {}),
        cause: e,
      });
    },
    P0002: (e) =>
      new AppError("NOT_FOUND", {
        message: /customer/.test(e.message) ? "Customer not found." : "Membership not found.",
        cause: e,
      }),
    "42501": (e) =>
      new AppError("FORBIDDEN", {
        message: /all branches/.test(e.message)
          ? "Only people who manage every branch can change memberships."
          : undefined,
        cause: e,
      }),
    MZ005: () => new AppError("FORBIDDEN", { message: "This business is not active." }),
  },
};

const membershipError = (error: Parameters<typeof toAppErrorFromDatabase>[0]) =>
  toAppErrorFromDatabase(error, ERRORS);

const COLUMNS =
  "id, name, description, kind, price, credit, validity_days, tax_rate_id, price_includes_tax, sac_code, is_active, membership_services(service_id, position, sessions)";

interface Row {
  id: string;
  name: string;
  description: string | null;
  kind: string;
  price: number | string;
  credit: number | string | null;
  validity_days: number;
  tax_rate_id: string | null;
  price_includes_tax: boolean | null;
  sac_code: string | null;
  is_active: boolean;
  membership_services: { service_id: string; position: number; sessions: number }[] | null;
}

function toMembership(row: Row): Membership {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    kind: row.kind === "value" ? "value" : "sessions",
    // numeric arrives as a number or a string depending on the driver.
    price: Number(row.price),
    credit: row.credit === null ? null : Number(row.credit),
    validityDays: row.validity_days,
    taxRateId: row.tax_rate_id,
    priceIncludesTax: row.price_includes_tax,
    sacCode: row.sac_code,
    isActive: row.is_active,
    services: [...(row.membership_services ?? [])]
      .sort((a, b) => a.position - b.position)
      .map((s) => ({ serviceId: s.service_id, sessions: s.sessions })),
  };
}

/** By name; on sale only unless includeInactive. */
export async function listMemberships(
  client: Client,
  tenantId: string,
  query: ListMembershipsQuery = {},
): Promise<Membership[]> {
  let request = client.from("memberships").select(COLUMNS).eq("tenant_id", tenantId);
  if (!query.includeInactive) request = request.eq("is_active", true);
  const { data, error } = await request.order("name").limit(200);
  if (error) throw membershipError(error);
  return ((data ?? []) as unknown as Row[]).map(toMembership);
}

/** NOT_FOUND for a missing, removed or invisible membership. */
export async function getMembership(
  client: Client,
  tenantId: string,
  id: string,
): Promise<Membership> {
  const { data, error } = await client
    .from("memberships")
    .select(COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw membershipError(error);
  if (!data) throw new AppError("NOT_FOUND", { message: "Membership not found." });
  return toMembership(data as unknown as Row);
}

/** Undefined keys are left out (PATCH semantics); null is kept (clears). */
function toColumns(input: UpdateMembershipInput & { kind?: string }): Json {
  const columns = {
    kind: input.kind,
    name: input.name,
    description: input.description,
    price: input.price,
    credit: input.credit,
    validity_days: input.validityDays,
    tax_rate_id: input.taxRateId,
    price_includes_tax: input.priceIncludesTax,
    sac_code: input.sacCode,
    is_active: input.isActive,
    services: input.services?.map((s) => ({ service_id: s.serviceId, sessions: s.sessions })),
  };
  return Object.fromEntries(Object.entries(columns).filter(([, v]) => v !== undefined)) as Json;
}

export async function createMembership(
  client: Client,
  tenantId: string,
  input: MembershipInput,
): Promise<Membership> {
  const { data: id, error } = await client.rpc("create_membership", {
    p_tenant_id: tenantId,
    p_data: toColumns(input),
  });
  if (error) throw membershipError(error);
  return getMembership(client, tenantId, id);
}

/** Changes only the fields given. Memberships already sold don't change. */
export async function updateMembership(
  client: Client,
  tenantId: string,
  id: string,
  input: UpdateMembershipInput,
): Promise<Membership> {
  await getMembership(client, tenantId, id);
  const { error } = await client.rpc("update_membership", {
    p_membership_id: id,
    p_changes: toColumns(input),
  });
  if (error) throw membershipError(error);
  return getMembership(client, tenantId, id);
}

/** Soft: no longer sold; customers keep theirs. */
export async function deleteMembership(
  client: Client,
  tenantId: string,
  id: string,
): Promise<void> {
  await getMembership(client, tenantId, id);
  const { error } = await client.rpc("delete_membership", { p_membership_id: id });
  if (error) throw membershipError(error);
}

// ── What customers hold ────────────────────────────────────────────────────

const amount = z.union([z.number(), z.string()]).transform(Number).nullable();
const invoiceRef = z
  .object({ id: z.string(), invoice_number: z.string() })
  .transform((i) => ({ id: i.id, invoiceNumber: i.invoice_number }))
  .nullable();
const heldSchema = z.array(
  z
    .object({
      id: z.string(),
      name: z.string(),
      kind: z.enum(["sessions", "value"]),
      status: z.enum(["active", "unpaid", "used", "expired", "cancelled"]),
      starts_on: z.string(),
      expires_on: z.string(),
      credit: amount,
      balance: amount,
      invoice: invoiceRef,
      services: z.array(
        z
          .object({
            service_id: z.string(),
            name: z.string(),
            sessions: z.number(),
            used: z.number(),
          })
          .transform(({ service_id, ...rest }) => ({ serviceId: service_id, ...rest })),
      ),
      uses: z.array(
        z.object({
          id: z.string(),
          at: z.string(),
          entry: z.enum(["redeemed", "restored"]),
          service: z.string().nullable(),
          sessions: z.number().nullable(),
          amount,
          invoice: invoiceRef,
        }),
      ),
    })
    .transform(({ starts_on, expires_on, ...rest }) => ({
      ...rest,
      startsOn: starts_on,
      expiresOn: expires_on,
    })),
);

/**
 * A customer's memberships, those that can be used first, each with its last
 * 50 uses. usable: only those, without their uses.
 */
export async function listCustomerMemberships(
  client: Client,
  customerId: string,
  options: { usable?: boolean } = {},
): Promise<CustomerMembership[]> {
  const { data, error } = await client.rpc("list_customer_memberships", {
    p_customer_id: customerId,
    p_usable: options.usable ?? false,
  });
  if (error) throw membershipError(error);
  const parsed = heldSchema.safeParse(data);
  if (!parsed.success) {
    throw new AppError("INTERNAL", {
      cause: new Error("list_customer_memberships returned an unexpected shape"),
    });
  }
  return parsed.data;
}
