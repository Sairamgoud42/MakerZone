/**
 * Task 8.1: customer notes, tags and history through the real API and PostgREST.
 * (Each role's rights, branch scope, the audit trail and paging edges are covered by pgTAP 061.)
 *
 *   Tara owns "Fern" (Growth, with the CRM module): Sam is Staff at Main;
 *   Priya and Ravi are customers; Asha did Priya's massage an hour ago.
 *   Uma owns "Umas" (Starter: no CRM module).
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postAppointmentInvoice } from "@/app/api/v1/appointments/[id]/invoice/route";
import { GET as getNotes, POST as postNote } from "@/app/api/v1/customers/[id]/notes/route";
import {
  DELETE as deleteNote,
  PATCH as patchNote,
} from "@/app/api/v1/customers/[id]/notes/[noteId]/route";
import { GET as getSummary } from "@/app/api/v1/customers/[id]/summary/route";
import { GET as getCustomerTags, PUT as putTags } from "@/app/api/v1/customers/[id]/tags/route";
import { GET as getTimeline } from "@/app/api/v1/customers/[id]/timeline/route";
import { GET as listCustomers, POST as postCustomer } from "@/app/api/v1/customers/route";
import { POST as acceptInvitation } from "@/app/api/v1/invitations/accept/route";
import { POST as invite } from "@/app/api/v1/invitations/route";
import { POST as postService } from "@/app/api/v1/services/route";
import { POST as postStaff } from "@/app/api/v1/staff/route";
import { DELETE as deleteTag, PATCH as patchTag } from "@/app/api/v1/tags/[id]/route";
import { GET as listTags } from "@/app/api/v1/tags/route";
import type { AppointmentInvoice } from "@/modules/appointments";
import type {
  CustomerHistorySummary,
  CustomerNote,
  CustomerTimeline,
  Tag,
  TagWithCount,
} from "@/modules/crm";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

// Invitation emails are captured instead of sent; their links carry the token.
const sent = vi.hoisted(() => [] as { to: string; text: string }[]);
vi.mock("@/services/email", async (original) => ({
  ...(await original<typeof import("@/services/email")>()),
  sendEmail: vi.fn(async (message: { to: string; text: string }) => {
    sent.push(message);
    return { id: null };
  }),
}));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

function tokenFor(email: string): string {
  const message = sent.findLast((m) => m.to === email);
  const token = message && /#token=([A-Za-z0-9_-]{43})/.exec(message.text)?.[1];
  if (!token) throw new Error(`no invitation email for ${email}`);
  return token;
}

describe.skipIf(!INTEGRATION)("customer notes, tags and history", () => {
  let tara: TestUser, sam: TestUser, uma: TestUser;
  let fern: string, umas: string, main: string;
  let priya: string, ravi: string, kai: string;
  let visit: string, visitStart: string, invoice: AppointmentInvoice;
  let pinned: string, samsNote: string;

  const as = (user: TestUser = tara, tenantId = fern) => ({ token: user.token, tenantId });
  const created = async (res: Awaited<ReturnType<typeof call>>) => {
    expect(res.status).toBe(201);
    return res.json.id as string;
  };
  const notesOf = async (customer: string, user: TestUser = tara) => {
    const res = await call(getNotes, `/api/v1/customers/${customer}/notes`, {
      ...as(user),
      params: { id: customer },
    });
    expect(res.status).toBe(200);
    return res.json.data as CustomerNote[];
  };
  const tag = (customer: string, tags: string[], user: TestUser = tara) =>
    call(putTags, `/api/v1/customers/${customer}/tags`, {
      ...as(user),
      method: "PUT",
      params: { id: customer },
      body: { tags },
    });
  const tagsOf = async (customer: string) => {
    const res = await call(getCustomerTags, `/api/v1/customers/${customer}/tags`, {
      ...as(),
      params: { id: customer },
    });
    expect(res.status).toBe(200);
    return (res.json.data as Tag[]).map((t) => t.name);
  };
  const tagNamed = async (name: string) => {
    const res = await call(listTags, "/api/v1/tags", as());
    expect(res.status).toBe(200);
    return (res.json.data as TagWithCount[]).find((t) => t.name === name)!;
  };
  const timeline = (query = "", user: TestUser = tara) =>
    call(getTimeline, `/api/v1/customers/${priya}/timeline${query}`, {
      ...as(user),
      params: { id: priya },
    });

  beforeAll(async () => {
    [tara, sam, uma] = await Promise.all([
      createUser("tara"),
      createUser("sam"),
      createUser("uma"),
    ]);
    const [f, u] = await Promise.all([
      userClient(tara.token).rpc("provision_tenant", {
        p_slug: slug("fern"),
        p_legal_name: "Fern",
        p_display_name: "Fern",
        p_business_type: "salon",
        p_plan_key: "growth",
      }),
      userClient(uma.token).rpc("provision_tenant", {
        p_slug: slug("umas"),
        p_legal_name: "Umas",
        p_display_name: "Umas",
        p_business_type: "salon",
      }),
    ]);
    if (f.error || u.error) throw f.error ?? u.error;
    fern = f.data;
    umas = u.data;
    const admin = adminClient();
    const branch = await admin
      .from("tenant_branches")
      .select("id")
      .eq("tenant_id", fern)
      .eq("is_default", true)
      .single();
    if (branch.error) throw branch.error;
    main = branch.data.id;
    const staffRole = await admin
      .from("roles")
      .select("id")
      .eq("tenant_id", fern)
      .eq("key", "staff")
      .single();
    if (staffRole.error) throw staffRole.error;

    // Sam joins as Staff at Main.
    const sentInvite = await call(invite, "/api/v1/invitations", {
      ...as(),
      method: "POST",
      body: {
        email: sam.email,
        roleIds: [staffRole.data.id],
        branchIds: [main],
        allBranches: false,
      },
    });
    expect(sentInvite.status).toBe(201);
    const accepted = await call(acceptInvitation, "/api/v1/invitations/accept", {
      method: "POST",
      token: sam.token,
      body: { token: tokenFor(sam.email) },
    });
    expect(accepted.status).toBe(200);

    const [asha, massage] = await Promise.all([
      created(
        await call(postStaff, "/api/v1/staff", {
          ...as(),
          method: "POST",
          body: { displayName: "Asha", branchIds: [main] },
        }),
      ),
      created(
        await call(postService, "/api/v1/services", {
          ...as(),
          method: "POST",
          body: { name: "Massage", durationMin: "60", price: "1500" },
        }),
      ),
    ]);
    // Ravi after Priya, so he lists first (newest first).
    priya = await created(
      await call(postCustomer, "/api/v1/customers", {
        ...as(),
        method: "POST",
        body: { fullName: "Priya" },
      }),
    );
    ravi = await created(
      await call(postCustomer, "/api/v1/customers", {
        ...as(),
        method: "POST",
        body: { fullName: "Ravi" },
      }),
    );
    kai = await created(
      await call(postCustomer, "/api/v1/customers", {
        ...as(uma, umas),
        method: "POST",
        body: { fullName: "Kai" },
      }),
    );

    // Priya's massage an hour ago, written directly (bookings can't be made in
    // the past), then billed through the API, which completes it.
    visitStart = new Date(Date.now() - 3_600_000).toISOString();
    const end = new Date(Date.now() - 60_000).toISOString();
    const appointment = await admin
      .from("appointments")
      .insert({
        tenant_id: fern,
        branch_id: main,
        customer_id: priya,
        primary_staff_id: asha,
        start_at: visitStart,
        end_at: end,
        created_by: tara.id,
      })
      .select("id")
      .single();
    if (appointment.error) throw appointment.error;
    visit = appointment.data.id;
    const line = await admin.from("appointment_services").insert({
      tenant_id: fern,
      appointment_id: visit,
      position: 1,
      service_id: massage,
      staff_id: asha,
      start_at: visitStart,
      end_at: end,
      blocked_start: visitStart,
      blocked_end: end,
      price: 1500,
    });
    if (line.error) throw line.error;
    const billed = await call(postAppointmentInvoice, `/api/v1/appointments/${visit}/invoice`, {
      ...as(),
      method: "POST",
      params: { id: visit },
      body: { version: 1 },
    });
    expect(billed.status).toBe(201);
    invoice = billed.json.invoice as AppointmentInvoice;
  }, 60_000);

  describe("notes", () => {
    it("are added by the owner and by Staff, pinned ones first", async () => {
      const first = await call(postNote, `/api/v1/customers/${priya}/notes`, {
        ...as(),
        method: "POST",
        params: { id: priya },
        body: { body: "  Allergic to nuts ", isPinned: true },
      });
      expect(first.status).toBe(201);
      expect(first.json).toMatchObject({ body: "Allergic to nuts", isPinned: true });
      pinned = first.json.id as string;

      const second = await call(postNote, `/api/v1/customers/${priya}/notes`, {
        ...as(sam),
        method: "POST",
        params: { id: priya },
        body: { body: "Likes it short" },
      });
      expect(second.status).toBe(201);
      samsNote = second.json.id as string;

      expect((await notesOf(priya, sam)).map((n) => n.id)).toEqual([pinned, samsNote]);
      expect(await notesOf(ravi)).toEqual([]);
    });

    it("must say something", async () => {
      const res = await call(postNote, `/api/v1/customers/${priya}/notes`, {
        ...as(),
        method: "POST",
        params: { id: priya },
        body: { body: "   " },
      });
      expect(res.status).toBe(422);
      expect(res.json.error?.code).toBe("VALIDATION_FAILED");
    });

    it("are changed and deleted by the owner, not by Staff", async () => {
      const path = `/api/v1/customers/${priya}/notes/${samsNote}`;
      const params = { id: priya, noteId: samsNote };
      const edit = await call(patchNote, path, {
        ...as(sam),
        method: "PATCH",
        params,
        body: { body: "Likes it very short" },
      });
      expect(edit.status).toBe(403);
      const remove = await call(deleteNote, path, { ...as(sam), method: "DELETE", params });
      expect(remove.status).toBe(403);

      const unpin = await call(patchNote, `/api/v1/customers/${priya}/notes/${pinned}`, {
        ...as(),
        method: "PATCH",
        params: { id: priya, noteId: pinned },
        body: { body: "Allergic to nuts and latex", isPinned: false },
      });
      expect(unpin.status).toBe(200);
      expect(unpin.json).toMatchObject({ body: "Allergic to nuts and latex", isPinned: false });
      expect((await call(deleteNote, path, { ...as(), method: "DELETE", params })).status).toBe(
        204,
      );
      expect((await notesOf(priya)).map((n) => n.body)).toEqual(["Allergic to nuts and latex"]);
      expect((await call(deleteNote, path, { ...as(), method: "DELETE", params })).status).toBe(
        404,
      );
    });

    it("can't be written straight to the table", async () => {
      const { error } = await userClient(sam.token)
        .from("customer_notes")
        .insert({ tenant_id: fern, customer_id: priya, body: "Sneaked in" });
      expect(error?.code).toBe("42501");
    });
  });

  describe("tags", () => {
    it("are given by Staff, once whatever the case, new names joining the list", async () => {
      const res = await tag(priya, ["VIP", " vip ", "Prefers  mornings"], sam);
      expect(res.status).toBe(200);
      expect((res.json.data as Tag[]).map((t) => t.name)).toEqual(["Prefers mornings", "VIP"]);

      const again = await tag(priya, ["vip", "Regular"]);
      expect((again.json.data as Tag[]).map((t) => t.name)).toEqual(["Regular", "VIP"]);
      const list = await call(listTags, "/api/v1/tags", as());
      expect((list.json.data as TagWithCount[]).map((t) => [t.name, t.customerCount])).toEqual([
        ["Prefers mornings", 0],
        ["Regular", 1],
        ["VIP", 1],
      ]);
    });

    it("are at most 20 per customer", async () => {
      const res = await tag(
        priya,
        Array.from({ length: 21 }, (_, i) => `Tag ${i}`),
      );
      expect(res.status).toBe(422);
      expect(await tagsOf(priya)).toEqual(["Regular", "VIP"]);
    });

    it("filter the customer list, which shows each one's tags", async () => {
      const regular = await tagNamed("Regular");
      const all = await call(listCustomers, "/api/v1/customers", as());
      expect(all.json.items).toEqual([
        expect.objectContaining({ id: ravi, tags: [] }),
        expect.objectContaining({ id: priya, tags: ["Regular", "VIP"] }),
      ]);
      const tagged = await call(listCustomers, `/api/v1/customers?tagId=${regular.id}`, as());
      expect(tagged.status).toBe(200);
      expect(tagged.json).toMatchObject({ total: 1, items: [{ id: priya }] });
    });

    it("are renamed and deleted by the owner, not by Staff", async () => {
      const vip = await tagNamed("VIP");
      const rename = (name: string, user: TestUser = tara) =>
        call(patchTag, `/api/v1/tags/${vip.id}`, {
          ...as(user),
          method: "PATCH",
          params: { id: vip.id },
          body: { name },
        });
      expect((await rename("Gold", sam)).status).toBe(403);
      const taken = await rename("regular");
      expect(taken.status).toBe(409);
      expect(taken.json.error?.code).toBe("CONFLICT");
      const renamed = await rename("Gold");
      expect(renamed.status).toBe(200);
      expect(renamed.json).toMatchObject({ id: vip.id, name: "Gold" });
      expect(await tagsOf(priya)).toEqual(["Gold", "Regular"]);

      const regular = await tagNamed("Regular");
      const removed = await call(deleteTag, `/api/v1/tags/${regular.id}`, {
        ...as(),
        method: "DELETE",
        params: { id: regular.id },
      });
      expect(removed.status).toBe(204);
      expect(await tagsOf(priya)).toEqual(["Gold"]);
    });
  });

  describe("history", () => {
    it("sums up visits and invoices", async () => {
      const res = await call(getSummary, `/api/v1/customers/${priya}/summary`, {
        ...as(),
        params: { id: priya },
      });
      expect(res.status).toBe(200);
      const summary = res.json as unknown as CustomerHistorySummary;
      expect(summary.appointments).toMatchObject({
        completed: 1,
        noShows: 0,
        cancelled: 0,
        upcoming: 0,
        nextAt: null,
      });
      expect(Date.parse(summary.appointments!.lastVisitAt!)).toBe(Date.parse(visitStart));
      expect(summary.invoices).toMatchObject({
        count: 1,
        total: invoice.grandTotal,
        paid: 0,
        due: invoice.grandTotal,
      });
    });

    it("lists the invoice, when she was added and the visit, latest first, a page at a time", async () => {
      const seen: CustomerTimeline["data"] = [];
      let query = "?limit=1";
      for (let page = 0; page < 3; page++) {
        const res = await timeline(query);
        expect(res.status).toBe(200);
        const { data, next } = res.json as unknown as CustomerTimeline;
        seen.push(...data);
        if (page < 2) {
          expect(next).not.toBeNull();
          query = `?limit=1&before=${encodeURIComponent(next!.before)}&beforeId=${next!.beforeId}`;
        } else {
          expect(next).toBeNull();
        }
      }
      expect(seen).toEqual([
        expect.objectContaining({
          kind: "invoice",
          id: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          status: "unpaid",
          branchName: "Main",
          appointmentId: visit,
        }),
        expect.objectContaining({ kind: "customer_added", id: priya, source: "manual" }),
        expect.objectContaining({
          kind: "appointment",
          id: visit,
          status: "completed",
          upcoming: false,
          branchName: "Main",
          services: [{ name: "Massage", staffName: "Asha" }],
        }),
      ]);
    });

    it("pages from a time and an id together", async () => {
      const res = await timeline(`?before=${encodeURIComponent(new Date().toISOString())}`);
      expect(res.status).toBe(422);
      expect(res.json.error?.code).toBe("VALIDATION_FAILED");
    });
  });

  describe("other businesses and plans", () => {
    it("see nothing of Fern's", async () => {
      const res = await call(getNotes, `/api/v1/customers/${priya}/notes`, {
        ...as(uma),
        params: { id: priya },
      });
      expect(res.status).toBe(403);
      expect(res.json.error?.code).toBe("NOT_A_MEMBER");

      const db = userClient(uma.token);
      const notes = await db.from("customer_notes").select("id").eq("tenant_id", fern);
      expect(notes.data).toEqual([]);
      const tags = await db.from("tags").select("id").eq("tenant_id", fern);
      expect(tags.data).toEqual([]);
      const history = await db.rpc("customer_timeline", {
        p_tenant_id: fern,
        p_customer_id: priya,
      });
      expect(history.error?.code).toBe("42501");
    });

    it("without the CRM module, have no notes, tags or history", async () => {
      const umasOwn = { ...as(uma, umas), params: { id: kai } };
      const notes = await call(getNotes, `/api/v1/customers/${kai}/notes`, umasOwn);
      expect(notes.status).toBe(403);
      expect(notes.json.error?.code).toBe("MODULE_NOT_ENTITLED");
      const history = await call(getTimeline, `/api/v1/customers/${kai}/timeline`, umasOwn);
      expect(history.json.error?.code).toBe("MODULE_NOT_ENTITLED");

      const list = await call(listCustomers, "/api/v1/customers", as(uma, umas));
      expect(list.status).toBe(200);
      expect(list.json.items).toEqual([expect.objectContaining({ id: kai })]);
      expect((list.json.items as object[])[0]).not.toHaveProperty("tags");
      const filtered = await call(
        listCustomers,
        `/api/v1/customers?tagId=${crypto.randomUUID()}`,
        as(uma, umas),
      );
      expect(filtered.json.error?.code).toBe("MODULE_NOT_ENTITLED");
    });
  });
});
