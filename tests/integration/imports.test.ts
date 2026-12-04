/**
 * Task 6.12: import / export through the real API and database.
 *
 *   Kai owns "Elm" (a customer and an 18% tax rate already there); Jo owns
 *   another business. Customers come in as CSV; services through the Excel
 *   template itself, filled in with exceljs.
 */
import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as postCustomer } from "@/app/api/v1/customers/route";
import { GET as exportFile } from "@/app/api/v1/exports/[entity]/route";
import { POST as commit } from "@/app/api/v1/imports/[id]/commit/route";
import { GET as problems } from "@/app/api/v1/imports/[id]/errors/route";
import { GET as listImports, POST as postImport } from "@/app/api/v1/imports/route";
import { GET as template } from "@/app/api/v1/imports/templates/[entity]/route";

import {
  INTEGRATION,
  adminClient,
  call,
  createUser,
  slug,
  userClient,
  type TestUser,
} from "./support";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: vi.fn(),
}));

type Handler = (request: Request, context: { params: Promise<unknown> }) => Promise<Response>;

describe.skipIf(!INTEGRATION)("import / export", () => {
  let kai: TestUser, jo: TestUser;
  let elm: string;

  beforeAll(async () => {
    [kai, jo] = await Promise.all([createUser("kai"), createUser("jo")]);
    const created = await userClient(kai.token).rpc("provision_tenant", {
      p_slug: slug("elm"),
      p_legal_name: "Elm",
      p_display_name: "Elm",
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    elm = created.data;
    const existing = await call(postCustomer, "/api/v1/customers", {
      token: kai.token,
      tenantId: elm,
      method: "POST",
      body: { fullName: "Old friend", phone: "98000 00099" },
    });
    if (existing.status !== 201) throw new Error(JSON.stringify(existing.json));
    const rate = await userClient(kai.token).rpc("create_tax_rate", {
      p_tenant_id: elm,
      p_data: { name: "GST 18%", rate: 18 },
    });
    if (rate.error) throw rate.error;
    await userClient(jo.token).rpc("provision_tenant", {
      p_slug: slug("jo-imp"),
      p_legal_name: "Jo",
      p_display_name: "Jo",
      p_business_type: "clinic",
    });
  });

  /** Calls a handler with a GET or a multipart POST, as a browser would. */
  async function send(
    handler: unknown,
    path: string,
    {
      user = kai,
      tenantId = elm,
      form,
      method,
      params = {},
    }: {
      user?: TestUser;
      tenantId?: string;
      form?: FormData;
      method?: string;
      params?: Record<string, string>;
    } = {},
  ): Promise<Response> {
    const request = new Request(`http://localhost:3000${path}`, {
      method: method ?? (form ? "POST" : "GET"),
      headers: { authorization: `Bearer ${user.token}`, "x-tenant-id": tenantId },
      body: form,
    });
    return (handler as Handler)(request, { params: Promise.resolve(params) });
  }

  const upload = (entity: string, name: string, content: BlobPart, user = kai) => {
    const form = new FormData();
    form.set("entity", entity);
    form.set("file", new File([content], name));
    return send(postImport, "/api/v1/imports", { form, user });
  };

  let customersJob: string;

  it("checks a customers file: ready rows and problems by row, nothing imported yet", async () => {
    const csv = [
      "Name *,Phone,Email,Agreed to offers",
      "Asha Rao,98765 43210,asha@example.com,yes",
      "Ravi,12345,,",
      "Old friend again,+91 98000 00099,,",
      '"=HYPERLINK(""http://x"",""click"")",98000 00011,,no',
    ].join("\r\n");
    const res = await upload("customers", "clients.csv", csv);
    expect(res.status).toBe(201);
    const job = await res.json();
    customersJob = job.id;
    expect(job).toMatchObject({ status: "validated", rowsTotal: 4, rowsReady: 2, problemCount: 2 });
    expect(job.problems.map((p: { line: number }) => p.line)).toEqual([3, 4]);
    const { count } = await adminClient()
      .from("customers")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", elm);
    expect(count).toBe(1);
  });

  it("imports the ready rows once, and reports every problem", async () => {
    const first = await send(commit, `/api/v1/imports/${customersJob}/commit`, {
      method: "POST",
      params: { id: customersJob },
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      status: "partially_completed",
      rowsSucceeded: 2,
      rowsFailed: 2,
    });
    const again = await send(commit, `/api/v1/imports/${customersJob}/commit`, {
      method: "POST",
      params: { id: customersJob },
    });
    expect((await again.json()).rowsSucceeded).toBe(2);
    const { data } = await adminClient()
      .from("customers")
      .select("full_name, source, marketing_consent")
      .eq("tenant_id", elm)
      .eq("source", "import");
    // Sorted here: the database collation may place "=" after letters.
    const imported = (data ?? []).sort((a, b) => (a.full_name < b.full_name ? -1 : 1));
    expect(imported).toEqual([
      { full_name: '=HYPERLINK("http://x","click")', source: "import", marketing_consent: false },
      { full_name: "Asha Rao", source: "import", marketing_consent: true },
    ]);

    const report = await send(problems, `/api/v1/imports/${customersJob}/errors`, {
      params: { id: customersJob },
    });
    expect(report.headers.get("content-type")).toContain("text/csv");
    const text = await report.text();
    expect(text).toContain("Row,Column,Problem");
    expect(text).toContain("A customer with this phone already exists.");

    const history = await call(listImports, "/api/v1/imports", { token: kai.token, tenantId: elm });
    expect((history.json as unknown as { id: string }[])[0].id).toBe(customersJob);
  });

  it("exports customers in the template's columns, with formulas defused", async () => {
    const csv = await send(exportFile, "/api/v1/exports/customers?format=csv", {
      params: { entity: "customers" },
    });
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-disposition")).toMatch(
      /^attachment; filename="customers-.+\.csv"$/,
    );
    const bytes = new Uint8Array(await csv.arrayBuffer());
    // A UTF-8 byte order mark first, so Excel reads the file as UTF-8 (decoding drops it).
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    expect(text.split("\r\n")[0]).toBe(
      "Name,Phone,Email,Customer code,Gender,Date of birth,Anniversary,Address line 1,Address line 2,City,State,PIN code,Notes,Agreed to offers",
    );
    expect(text).toContain("Asha Rao,'+91 98765 43210,asha@example.com");
    expect(text).toContain('"\'=HYPERLINK(""http://x"",""click"")"');

    const xlsx = await send(exportFile, "/api/v1/exports/customers?format=xlsx", {
      params: { entity: "customers" },
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await xlsx.arrayBuffer());
    expect(workbook.worksheets[0].actualRowCount).toBe(4); // header + 3 customers
  });

  it("imports services through the Excel template, with categories and tax rates", async () => {
    const res = await send(template, "/api/v1/imports/templates/services?format=xlsx", {
      params: { entity: "services" },
    });
    expect(res.headers.get("content-type")).toContain("spreadsheetml");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await res.arrayBuffer());
    expect(workbook.worksheets.map((s) => s.name)).toEqual(["Services", "How to fill"]);
    const sheet = workbook.worksheets[0];
    sheet.spliceRows(2, 1); // the example row
    sheet.addRow(["Haircut", "Hair", 30, 500, "18", "", "999721", 0, 10, "yes", ""]);
    sheet.addRow([
      "Hair colour",
      "hair",
      90,
      1800,
      "GST 18%",
      "no",
      "",
      "",
      "",
      "",
      "Ammonia free",
    ]);
    sheet.addRow(["Head massage", "", 20, 300, "", "", "", "", "", "no", ""]);
    const filled = new Uint8Array(await workbook.xlsx.writeBuffer());

    const checked = await upload("services", "services.xlsx", filled);
    expect(checked.status).toBe(201);
    const job = await checked.json();
    expect(job).toMatchObject({ rowsTotal: 3, rowsReady: 3, problemCount: 0 });
    const done = await send(commit, `/api/v1/imports/${job.id}/commit`, {
      method: "POST",
      params: { id: job.id },
    });
    expect(await done.json()).toMatchObject({ status: "completed", rowsSucceeded: 3 });

    const { data } = await adminClient()
      .from("services")
      .select("name, price, is_online_bookable, service_categories(name), tax_rates(rate)")
      .eq("tenant_id", elm);
    const services = (data ?? []).sort((a, b) => (a.name < b.name ? -1 : 1));
    expect(services).toEqual([
      {
        name: "Hair colour",
        price: 1800,
        is_online_bookable: true,
        service_categories: { name: "Hair" },
        tax_rates: { rate: 18 },
      },
      {
        name: "Haircut",
        price: 500,
        is_online_bookable: true,
        service_categories: { name: "Hair" },
        tax_rates: { rate: 18 },
      },
      {
        name: "Head massage",
        price: 300,
        is_online_bookable: false,
        service_categories: null,
        tax_rates: null,
      },
    ]);
  });

  it("keeps imports inside the business", async () => {
    const res = await upload("customers", "x.csv", "Name\nZed", jo);
    expect(res.status).toBe(403);
    const other = await send(commit, `/api/v1/imports/${customersJob}/commit`, {
      user: jo,
      tenantId: elm,
      method: "POST",
      params: { id: customersJob },
    });
    expect(other.status).toBe(403);
  });
});
