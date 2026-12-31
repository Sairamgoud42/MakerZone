/**
 * Task 12.7: a whole account deletion through the real routes, PostgREST, the
 * job and Storage. (Every rule in detail: pgTAP 099; the job's steps: unit
 * tests.)
 *
 *   Asha owns "Neem", with a customer, an invoice and an uploaded file; Ravi
 *   owns another business. Asha asks to delete Neem, cancels, asks again; on
 *   the day the job deletes Neem's data and files, keeps its invoice without
 *   the customer, and leaves Ravi's business alone. Super Admin sees it all.
 */
import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  DELETE as cancelDeletion,
  GET as readDeletion,
  POST as requestDeletion,
} from "@/app/api/v1/account-deletion/route";
import { POST as adminCancel } from "@/app/api/v1/admin/tenants/[id]/deletion/cancel/route";
import { GET as adminDeletion } from "@/app/api/v1/admin/tenants/[id]/deletion/route";
import { POST as postInvoice } from "@/app/api/v1/invoices/route";
import { runAccountDeletions } from "@/modules/privacy/server";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  createVerifiedPlatformAdmin,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

describe.skipIf(!INTEGRATION)("account deletion", () => {
  let asha: TestUser, ravi: TestUser, admin: TestUser;
  let neem: string, other: string, invoiceId: string, path: string;
  const neemSlug = slug("delete-neem");

  const provision = async (user: TestUser, name: string, s: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: s,
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    return created.data;
  };
  const ask = (body: unknown, user = asha) =>
    call(requestDeletion, "/api/v1/account-deletion", {
      token: user.token,
      tenantId: neem,
      method: "POST",
      body,
    });

  beforeAll(async () => {
    [asha, ravi, admin] = await Promise.all([
      createUser("asha-delete"),
      createUser("ravi-delete"),
      createVerifiedPlatformAdmin("admin-delete"),
    ]);
    [neem, other] = await Promise.all([
      provision(asha, "Neem", neemSlug),
      provision(ravi, "Other", slug("delete-other")),
    ]);
    const db = adminClient();
    const customers = await db
      .from("customers")
      .insert([
        { tenant_id: neem, full_name: "Meena Rao", phone_e164: "+919800000001" },
        { tenant_id: other, full_name: "Not Neem's" },
      ])
      .select("id, tenant_id");
    if (customers.error) throw customers.error;
    const meena = customers.data.find((c) => c.tenant_id === neem)!.id;
    const branch = await db
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", neem)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    const invoice = await call(postInvoice, "/api/v1/invoices", {
      token: asha.token,
      tenantId: neem,
      method: "POST",
      body: {
        branchId: branch.data.id,
        customerId: meena,
        billTo: { name: "Meena Rao", phone: "+919800000001" },
        notes: "Meena prefers mornings",
        lines: [{ description: "Haircut", unitPrice: 500, qty: 1 }],
      },
    });
    if (invoice.status !== 201) throw new Error(JSON.stringify(invoice.json));
    invoiceId = invoice.json.id as string;
    path = `${neem}/core/customers/${randomUUID()}/${randomUUID()}.pdf`;
    const stored = await db.storage
      .from("tenant-files")
      .upload(path, new TextEncoder().encode("%PDF-1.4\n%%EOF\n"), {
        contentType: "application/pdf",
      });
    if (stored.error) throw stored.error;
  }, 60_000);

  it("asks the owner to type the web address name", async () => {
    const wrong = await ask({ confirm: "neem" });
    expect(wrong.status).toBe(422);
    expect(wrong.json.error?.code).toBe("VALIDATION_FAILED");

    const read = await call(readDeletion, "/api/v1/account-deletion", {
      token: asha.token,
      tenantId: neem,
    });
    expect(read.status).toBe(200);
    expect(read.json).toMatchObject({ confirmWith: neemSlug, graceDays: 30, deletion: null });
  });

  it("schedules it 30 days ahead, once", async () => {
    const asked = await ask({ confirm: neemSlug.toUpperCase(), reason: "Closing the shop" });
    expect(asked.status).toBe(201);
    expect(asked.json).toMatchObject({ status: "scheduled", reason: "Closing the shop" });
    const days = (Date.parse(asked.json.scheduledFor as string) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    const again = await ask({ confirm: neemSlug });
    expect(again.status).toBe(409);
  });

  it("is not another business's to delete or see", async () => {
    const theirs = await call(readDeletion, "/api/v1/account-deletion", {
      token: ravi.token,
      tenantId: neem,
    });
    expect(theirs.status).toBe(403);
    const cancel = await call(cancelDeletion, "/api/v1/account-deletion", {
      token: ravi.token,
      tenantId: neem,
      method: "DELETE",
    });
    expect(cancel.status).toBe(403);
  });

  it("can be cancelled, by the owner or Super Admin", async () => {
    const cancelled = await call(cancelDeletion, "/api/v1/account-deletion", {
      token: asha.token,
      tenantId: neem,
      method: "DELETE",
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.json).toMatchObject({ status: "cancelled" });
    const none = await call(cancelDeletion, "/api/v1/account-deletion", {
      token: asha.token,
      tenantId: neem,
      method: "DELETE",
    });
    expect(none.status).toBe(404);

    expect((await ask({ confirm: neemSlug })).status).toBe(201);
    const bySupport = await call(adminCancel, `/api/v1/admin/tenants/${neem}/deletion/cancel`, {
      token: admin.token,
      method: "POST",
      params: { id: neem },
      body: { reason: "The owner called" },
    });
    expect(bySupport.status).toBe(200);
    expect(bySupport.json).toMatchObject({ status: "cancelled" });
  });

  it("on the day, the job deletes the business but keeps its invoice", async () => {
    expect((await ask({ confirm: neemSlug })).status).toBe(201);
    const db = adminClient();
    const due = await db
      .from("data_requests")
      .update({ scheduled_for: new Date(Date.now() - 60_000).toISOString() })
      .eq("tenant_id", neem)
      .eq("type", "deletion")
      .eq("status", "scheduled");
    if (due.error) throw due.error;

    const run = await runAccountDeletions({ budgetMs: 100_000 });
    expect(run.deleted).toBeGreaterThanOrEqual(1);

    const [customers, invoice, tenant, theirs, request] = await Promise.all([
      db.from("customers").select("id").eq("tenant_id", neem),
      db.from("invoices").select("customer_id, notes, bill_to").eq("id", invoiceId).single(),
      db.from("tenants").select("display_name, slug, status").eq("id", neem).single(),
      db.from("customers").select("full_name").eq("tenant_id", other),
      db
        .from("data_requests")
        .select("status, retain_until")
        .eq("tenant_id", neem)
        .eq("type", "deletion")
        .eq("status", "deleted")
        .single(),
    ]);
    expect(customers.data).toEqual([]);
    expect(invoice.data).toEqual({ customer_id: null, notes: null, bill_to: {} });
    expect(tenant.data).toMatchObject({ display_name: "Deleted business", status: "closed" });
    expect(tenant.data!.slug).toMatch(/^deleted-[0-9a-f]{12}$/);
    expect(theirs.data).toEqual([{ full_name: "Not Neem's" }]);
    expect(request.data!.status).toBe("deleted");

    const listed = await db.storage
      .from("tenant-files")
      .list(path.split("/").slice(0, -1).join("/"));
    expect(listed.data ?? []).toEqual([]);

    // Asha is no longer a member of it.
    const read = await call(readDeletion, "/api/v1/account-deletion", {
      token: asha.token,
      tenantId: neem,
    });
    expect(read.status).toBe(403);
  }, 150_000);

  it("Super Admin sees every step", async () => {
    const seen = await call(adminDeletion, `/api/v1/admin/tenants/${neem}/deletion`, {
      token: admin.token,
      params: { id: neem },
    });
    expect(seen.status).toBe(200);
    expect(seen.json.deletion).toMatchObject({ status: "deleted" });
    const events = (seen.json.history as { event: string }[]).map((h) => h.event);
    expect(events).toEqual(
      expect.arrayContaining(["requested", "cancelled", "started", "completed"]),
    );
    expect(events.filter((e) => e === "requested")).toHaveLength(3);

    const notAdmin = await call(adminDeletion, `/api/v1/admin/tenants/${neem}/deletion`, {
      token: asha.token,
      params: { id: neem },
    });
    // The admin portal doesn't reveal itself to others.
    expect(notAdmin.status).toBe(404);
  });
});
