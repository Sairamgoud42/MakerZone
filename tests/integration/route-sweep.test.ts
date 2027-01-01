/**
 * Phase 12B, test gap closure (§30 "Tenant isolation: tenant A user calling
 * every endpoint with tenant B IDs/headers → 403/404"). Every API route is
 * found from the files, so a new route is swept without being listed here.
 * Each of its methods is called by people who must get nothing:
 *
 *   signed out     no session at all
 *   forged token   a Bearer token that isn't Supabase's
 *   outsider       Bala, owner of "Care", sending "Glow" as the business
 *   own business   Bala in Care, with the ids of Glow's records
 *
 * The URLs carry real ids of Glow's records (a branch, staff, a service, a
 * customer, an appointment...), every one named "Zenobia ...". Nothing may
 * break (5xx). The first three may not succeed either: each answer must be one
 * of the refusals its kind of route gives. "Own business" may succeed only for
 * itself (a report of Care's own data, say). No answer to anyone may carry
 * "Zenobia", and at the end Glow's records must be exactly as they were.
 *
 * The routes' own tests check what members get; this one only checks the
 * door. Public routes (the booking portal, the help centre, sign-in) are left
 * out: anyone may call them.
 */
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postAppointment } from "@/app/api/v1/appointments/route";
import { POST as postCustomerGroup } from "@/app/api/v1/customer-groups/route";
import { POST as postCustomer } from "@/app/api/v1/customers/route";
import { POST as postGoodsReceipt } from "@/app/api/v1/goods-receipts/route";
import { GET as listMembers } from "@/app/api/v1/members/route";
import { POST as postOpeningStock } from "@/app/api/v1/opening-stock/route";
import { POST as postProductCategory } from "@/app/api/v1/product-categories/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as postPurchaseOrder } from "@/app/api/v1/purchase-orders/route";
import { POST as postCategory } from "@/app/api/v1/service-categories/route";
import { PUT as putServiceStaff } from "@/app/api/v1/services/[id]/staff/route";
import { POST as postService } from "@/app/api/v1/services/route";
import { PUT as putSchedule } from "@/app/api/v1/staff/[id]/schedules/route";
import { POST as postStaff } from "@/app/api/v1/staff/route";
import { POST as postTaxRate } from "@/app/api/v1/tax-rates/route";
import { POST as postSupplier } from "@/app/api/v1/suppliers/route";
import { POST as postWarehouse } from "@/app/api/v1/warehouses/route";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

// Outside a Next.js request there is no after() and no cache.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("next/cache", async (original) => ({
  ...(await original<typeof import("next/cache")>()),
  cacheTag: vi.fn(),
  cacheLife: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
// No request scope either: a call without a token finds no session cookie.
vi.mock("next/headers", async (original) => ({
  ...(await original<typeof import("next/headers")>()),
  cookies: async () => ({
    getAll: () => [],
    get: () => undefined,
    set: () => {},
    has: () => false,
  }),
  headers: async () => new Headers(),
}));
vi.mock("@/services/email", async (original) => ({
  ...(await original<typeof import("@/services/email")>()),
  sendEmail: vi.fn(async () => ({ id: null })),
}));

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
type Handler = (request: Request, context: { params: Promise<object> }) => Promise<Response>;
type RouteModule = Partial<Record<(typeof METHODS)[number], Handler>>;

const modules = import.meta.glob<RouteModule>("../../src/app/api/**/route.ts");

/** "/api/v1/branches/[id]" for "../../src/app/api/v1/branches/[id]/route.ts". */
const pathOf = (file: string) => file.replace("../../src/app", "").replace(/\/route\.ts$/, "");

type Kind = "public" | "user" | "tenant" | "admin" | "internal" | "signed";

/** Anyone may call these; their own tests cover them. */
const PUBLIC = [
  /^\/api\/public\//,
  /^\/api\/health/,
  /^\/api\/branding\//,
  /^\/api\/v1\/auth\//,
  /^\/api\/v1\/help\//,
  /^\/api\/v1\/platform\/notice$/,
  /^\/api\/v1\/tenants\/slug-availability$/,
  /^\/api\/v1\/invitations\/preview$/,
];
/** About the signed-in person, not a business: only a session is needed. */
const USER = [
  /^\/api\/v1\/me(\/|$)/,
  /^\/api\/v1\/notifications$/,
  /^\/api\/v1\/tenants$/,
  /^\/api\/v1\/invitations\/accept$/,
];

function kindOf(path: string): Kind {
  if (PUBLIC.some((p) => p.test(path))) return "public";
  if (USER.some((p) => p.test(path))) return "user";
  if (path.startsWith("/api/v1/admin/")) return "admin";
  if (path.startsWith("/api/internal/")) return "internal";
  if (path.startsWith("/api/webhooks/") || path.startsWith("/api/hooks/")) return "signed";
  return "tenant";
}

const CALLERS = ["signed out", "forged token", "outsider", "own business"] as const;
type Caller = (typeof CALLERS)[number];

/**
 * What each caller may be told. A list: only those statuses. "any": whatever
 * the route says, short of breaking. null: not called (a user route serves
 * anyone signed in).
 */
const ANSWERS: Record<Exclude<Kind, "public">, Record<Caller, number[] | "any" | null>> = {
  // 422: the input was checked first; nothing was read or written.
  tenant: {
    "signed out": [401, 422],
    "forged token": [401, 422],
    outsider: [403, 404, 422, 429],
    "own business": "any",
  },
  user: {
    "signed out": [401, 422],
    "forged token": [401, 422],
    outsider: null,
    "own business": null,
  },
  // The admin portal doesn't show itself to anyone else.
  admin: {
    "signed out": [401, 404, 422],
    "forged token": [401, 404, 422],
    outsider: [404, 422],
    "own business": null,
  },
  internal: {
    "signed out": [401, 403, 404],
    "forged token": [401, 403, 404],
    outsider: [401, 403, 404],
    "own business": null,
  },
  // Webhooks and the auth hook: no signature.
  signed: {
    "signed out": [400, 401, 403, 404, 422],
    "forged token": [400, 401, 403, 404, 422],
    outsider: [400, 401, 403, 404, 422],
    "own business": null,
  },
};

/** Values for the dynamic segments that aren't Glow's records: plausible, and nobody's. */
const SEGMENTS: Record<string, string> = {
  report: "sales",
  kind: "logo",
  slug: "sweep",
  token: "Xy7Qp2Lm9Rt4Vb6Nc8Kd1Hf3Gj5Sw0Za",
  key: "support.email",
  entity: "customers",
  channel: "sms",
  part: "1",
  metric: "customers",
  module: "crm",
  requires: "core",
  cycle: "monthly",
  docType: "invoice",
  scope: "tenant",
  action: "approve",
  eventKey: "appointment.reminder",
  feature: "sweep",
};

/**
 * Bodies that would change Glow's records if a door were open (an empty body
 * mostly stops at validation). Keyed "METHOD path".
 */
const BODIES: Record<string, unknown> = {
  "PATCH /api/v1/branches/[id]": { name: "Hacked" },
  "PATCH /api/v1/customers/[id]": { fullName: "Hacked" },
  "POST /api/v1/customers/[id]/notes": { body: "Hacked" },
  "PUT /api/v1/customers/[id]/tags": { tags: ["Hacked"] },
  "PATCH /api/v1/customer-groups/[id]": { name: "Hacked" },
  "PATCH /api/v1/members/[id]": { status: "suspended" },
  "PATCH /api/v1/products/[id]": { name: "Hacked" },
  "PATCH /api/v1/product-categories/[id]": { name: "Hacked" },
  "PATCH /api/v1/product-variants/[id]": { sellingPrice: 1 },
  "PATCH /api/v1/services/[id]": { name: "Hacked" },
  "PATCH /api/v1/service-categories/[id]": { name: "Hacked" },
  "PATCH /api/v1/staff/[id]": { displayName: "Hacked" },
  "PATCH /api/v1/tax-rates/[id]": { name: "Hacked" },
  "PATCH /api/v1/warehouses/[id]": { name: "Hacked", isDefault: true },
  "PATCH /api/v1/suppliers/[id]": { name: "Hacked", isActive: false },
  "PATCH /api/v1/purchase-orders/[id]": { notes: "Hacked" },
  "POST /api/v1/purchase-orders/[id]/cancel": { reason: "Hacked" },
  "PATCH /api/v1/inventory-settings": { allowNegativeStock: true },
  // "POST /api/v1/opening-stock" and "POST /api/v1/goods-receipts": set once
  // Glow's warehouse exists.
  "POST /api/v1/appointments/[id]/cancel": { reason: "Hacked" },
};

const MARKER = "Zenobia";

/** A Monday one to two weeks ahead, 10:00 in India. */
const MONDAY_10 = (() => {
  const day = new Date(Date.now() + 8 * 86_400_000);
  while (day.getUTCDay() !== 1) day.setUTCDate(day.getUTCDate() + 1);
  return `${day.toISOString().slice(0, 10)}T10:00:00+05:30`;
})();

const routes = Object.keys(modules)
  .map((file) => ({ file, path: pathOf(file) }))
  .map((r) => ({ ...r, kind: kindOf(r.path) }))
  .filter((r) => r.kind !== "public")
  .sort((a, b) => a.path.localeCompare(b.path));

/** Glow's records, read straight from the tables (before and after the sweep). */
const RECORDS = [
  ["tenant_branches", "branch"],
  ["staff", "staff"],
  ["services", "service"],
  ["service_categories", "category"],
  ["tax_rates", "taxRate"],
  ["customers", "customer"],
  ["customer_groups", "group"],
  ["appointments", "appointment"],
  ["tenant_users", "member"],
  ["product_categories", "productCategory"],
  ["products", "product"],
  ["product_variants", "variant"],
  ["warehouses", "warehouse"],
  ["suppliers", "supplier"],
  ["purchase_orders", "purchaseOrder"],
  ["goods_receipts", "goodsReceipt"],
] as const;
type Glow = Record<(typeof RECORDS)[number][1], string> & { tenant: string; owner: string };

describe.skipIf(!INTEGRATION)("every route refuses who mustn't use it", () => {
  let bala: TestUser;
  let care: string;
  const glow = {} as Glow;
  let before: unknown[];

  const snapshot = () =>
    Promise.all(
      RECORDS.map(async ([table, key]) => {
        const { data, error } = await adminClient()
          .from(table)
          .select("*")
          .eq("id", glow[key])
          .single();
        if (error) throw new Error(`${table} ${glow[key]}: ${error.message}`);
        return data;
      }),
    );

  beforeAll(async () => {
    const asha = await createUser("asha-sweep");
    bala = await createUser("bala-sweep");
    const provision = async (user: TestUser, name: string) => {
      const created = await userClient(user.token).rpc("provision_tenant", {
        p_slug: slug(`sweep-${name.toLowerCase()}`),
        p_legal_name: name,
        p_display_name: name,
        p_business_type: "salon",
        p_plan_key: "professional",
        p_timezone: "Asia/Kolkata",
      });
      if (created.error) throw created.error;
      return created.data;
    };
    [glow.tenant, care] = await Promise.all([provision(asha, "Glow"), provision(bala, "Care")]);
    glow.owner = asha.id;

    // Glow's records, made through the API as Asha.
    const as = { token: asha.token, tenantId: glow.tenant };
    const create = async (handler: unknown, path: string, body: unknown) => {
      const res = await call(handler, path, { ...as, method: "POST", body });
      if (res.status !== 201) throw new Error(`${path}: ${res.status} ${res.text}`);
      return res.json.id as string;
    };
    const branch = await adminClient()
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", glow.tenant)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    glow.branch = branch.data.id;
    [glow.staff, glow.service, glow.customer, glow.category, glow.taxRate, glow.group] =
      await Promise.all([
        create(postStaff, "/api/v1/staff", {
          displayName: `${MARKER} Stylist`,
          branchIds: [glow.branch],
        }),
        create(postService, "/api/v1/services", {
          name: `${MARKER} Haircut`,
          durationMin: "60",
          price: "1500",
        }),
        create(postCustomer, "/api/v1/customers", { fullName: `${MARKER} Quill` }),
        create(postCategory, "/api/v1/service-categories", { name: `${MARKER} Hair` }),
        create(postTaxRate, "/api/v1/tax-rates", { name: `${MARKER} GST`, rate: "18" }),
        create(postCustomerGroup, "/api/v1/customer-groups", { name: `${MARKER} Regulars` }),
      ]);
    const linked = await call(putServiceStaff, `/api/v1/services/${glow.service}/staff`, {
      ...as,
      method: "PUT",
      params: { id: glow.service },
      body: { staff: [{ staffId: glow.staff }] },
    });
    if (linked.status !== 204) throw new Error(`service staff: ${linked.status} ${linked.text}`);
    const hours = await call(putSchedule, `/api/v1/staff/${glow.staff}/schedules`, {
      ...as,
      method: "PUT",
      params: { id: glow.staff },
      body: {
        hours: [{ weekday: "mon", branchId: glow.branch, start: "09:00", end: "18:00" }],
        breaks: [],
      },
    });
    if (hours.status !== 204) throw new Error(`schedule: ${hours.status} ${hours.text}`);
    glow.appointment = await create(postAppointment, "/api/v1/appointments", {
      branchId: glow.branch,
      customerId: glow.customer,
      services: [{ serviceId: glow.service }],
      startAt: MONDAY_10,
      idempotencyKey: "sweep",
    });
    glow.productCategory = await create(postProductCategory, "/api/v1/product-categories", {
      name: `${MARKER} Hair care`,
    });
    const product = await call(postProduct, "/api/v1/products", {
      ...as,
      method: "POST",
      body: {
        name: `${MARKER} Shampoo`,
        categoryId: glow.productCategory,
        variants: [{ sku: "ZEN-1", barcode: "8900000000099", sellingPrice: "450" }],
      },
    });
    if (product.status !== 201) throw new Error(`product: ${product.status} ${product.text}`);
    glow.product = product.json.id as string;
    const variant = (product.json.variants as { id: string }[] | undefined)?.[0];
    if (!variant) throw new Error(`product variants: ${product.text}`);
    glow.variant = variant.id;
    glow.warehouse = await create(postWarehouse, "/api/v1/warehouses", {
      branchId: glow.branch,
      name: `${MARKER} Store`,
      code: "ZEN",
    });
    const counted = await call(postOpeningStock, "/api/v1/opening-stock", {
      ...as,
      method: "POST",
      body: { warehouseId: glow.warehouse, lines: [{ variantId: glow.variant, quantity: "5" }] },
    });
    if (counted.status !== 201) throw new Error(`opening stock: ${counted.status} ${counted.text}`);
    BODIES["POST /api/v1/opening-stock"] = {
      warehouseId: glow.warehouse,
      note: "Hacked",
      lines: [{ variantId: glow.variant, quantity: "1000" }],
    };
    glow.supplier = await create(postSupplier, "/api/v1/suppliers", {
      name: `${MARKER} Oils`,
      gstin: "29ABCDE1234F1Z5",
      paymentTermsDays: 30,
    });
    glow.purchaseOrder = await create(postPurchaseOrder, "/api/v1/purchase-orders", {
      supplierId: glow.supplier,
      warehouseId: glow.warehouse,
      notes: `${MARKER} order`,
      lines: [{ variantId: glow.variant, quantity: "3", unitCost: "200" }],
    });
    glow.goodsReceipt = await create(postGoodsReceipt, "/api/v1/goods-receipts", {
      supplierId: glow.supplier,
      warehouseId: glow.warehouse,
      supplierRef: `${MARKER}-1`,
      lines: [{ variantId: glow.variant, quantity: "2", unitCost: "180" }],
    });
    BODIES["POST /api/v1/goods-receipts"] = {
      supplierId: glow.supplier,
      warehouseId: glow.warehouse,
      notes: "Hacked",
      lines: [{ variantId: glow.variant, quantity: "1000" }],
    };
    const members = await call(listMembers, "/api/v1/members", as);
    const owner = (members.json.data as { id: string; userId: string }[] | undefined)?.find(
      (m) => m.userId === asha.id,
    );
    if (!owner) throw new Error(`members: ${members.status} ${members.text}`);
    glow.member = owner.id;

    before = await snapshot();
  }, 120_000);

  it("finds the routes", () => {
    // The glob sees the whole API (247 routes, 143 of them a business's, at Phase 12B).
    expect(Object.keys(modules).length).toBeGreaterThan(200);
    expect(routes.filter((r) => r.kind === "tenant").length).toBeGreaterThan(130);
  });

  /** Glow's record for a segment, by the resource it follows. */
  function segment(path: string, name: string): string {
    if (name === "branchId") return glow.branch;
    if (name === "serviceId") return glow.service;
    if (name === "userId") return glow.owner;
    if (name === "id") {
      const resource = /^\/api\/v1\/([^/]+)\/\[id\]/.exec(path)?.[1];
      const record = {
        branches: glow.branch,
        staff: glow.staff,
        services: glow.service,
        "service-categories": glow.category,
        "tax-rates": glow.taxRate,
        customers: glow.customer,
        "customer-groups": glow.group,
        appointments: glow.appointment,
        members: glow.member,
        products: glow.product,
        "product-categories": glow.productCategory,
        "product-variants": glow.variant,
        warehouses: glow.warehouse,
        suppliers: glow.supplier,
        "purchase-orders": glow.purchaseOrder,
        "goods-receipts": glow.goodsReceipt,
      }[resource ?? ""];
      if (record) return record;
    }
    return SEGMENTS[name] ?? randomUUID();
  }

  const headersFor = (caller: Caller): Record<string, string> => {
    switch (caller) {
      case "signed out":
        return { "x-tenant-id": glow.tenant };
      case "forged token":
        return { "x-tenant-id": glow.tenant, authorization: "Bearer not-a-real-token" };
      case "outsider":
        return { "x-tenant-id": glow.tenant, authorization: `Bearer ${bala.token}` };
      case "own business":
        return { "x-tenant-id": care, authorization: `Bearer ${bala.token}` };
    }
  };

  it.each(routes)("$path ($kind)", async ({ file, path, kind }) => {
    const mod = await modules[file]();
    const methods = METHODS.filter((m) => mod[m]);
    expect(methods.length, "a route with no handler").toBeGreaterThan(0);

    const params = Object.fromEntries(
      [...path.matchAll(/\[(\w+)\]/g)].map(([, name]) => [name, segment(path, name)]),
    );
    const url = `http://localhost:3000${path.replace(/\[(\w+)\]/g, (_, n: string) => params[n])}`;
    const findings: string[] = [];

    for (const method of methods) {
      const handler = mod[method]!;
      const body =
        method === "GET" || method === "DELETE"
          ? undefined
          : JSON.stringify(BODIES[`${method} ${path}`] ?? {});
      for (const caller of CALLERS) {
        const allowed = ANSWERS[kind as Exclude<Kind, "public">][caller];
        if (allowed === null) continue;
        const request = new Request(url, {
          method,
          headers: {
            ...headersFor(caller),
            ...(body ? { "content-type": "application/json" } : {}),
          },
          body,
        });
        let status: number, text: string;
        try {
          const response = await handler(request, { params: Promise.resolve(params) });
          status = response.status;
          text = await response.text();
        } catch (error) {
          findings.push(`${method} as ${caller}: threw ${String(error)}`);
          continue;
        }
        if (status >= 500 || (allowed !== "any" && !allowed.includes(status)))
          findings.push(`${method} as ${caller}: ${status} ${text.slice(0, 200)}`);
        else if (text.includes(MARKER))
          findings.push(`${method} as ${caller}: ${status} shows Glow's data`);
      }
    }
    expect(findings).toEqual([]);
  });

  it("leaves Glow's records as they were", async () => {
    expect(await snapshot()).toEqual(before);
  });
});
