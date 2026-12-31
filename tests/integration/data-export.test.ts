/**
 * Task 12.6: a whole data export through the real routes, PostgREST, the job
 * and Storage. (Every rule in detail: pgTAP 098; the job's steps: unit tests.)
 *
 *   Asha owns "Tulsi", with two customers and an uploaded file; Ravi owns
 *   another business with a customer of its own. Asha asks for an export,
 *   the job writes it, and the ZIP she downloads holds Tulsi's data only.
 */
import { randomUUID } from "node:crypto";

import { unzipSync } from "fflate";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { GET as downloadPart } from "@/app/api/v1/data-exports/[id]/parts/[part]/route";
import { GET as listExports, POST as requestExport } from "@/app/api/v1/data-exports/route";
import { runDataExports } from "@/modules/privacy/server";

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

const text = (bytes: Uint8Array | undefined) =>
  new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");

describe.skipIf(!INTEGRATION)("data export", () => {
  let asha: TestUser, ravi: TestUser;
  let tulsi: string, other: string, exportId: string, fileId: string;

  const provision = async (user: TestUser, name: string) => {
    const created = await userClient(user.token).rpc("provision_tenant", {
      p_slug: slug(`export-${name.toLowerCase()}`),
      p_legal_name: name,
      p_display_name: name,
      p_business_type: "salon",
    });
    if (created.error) throw created.error;
    return created.data;
  };

  beforeAll(async () => {
    [asha, ravi] = await Promise.all([createUser("asha-export"), createUser("ravi-export")]);
    [tulsi, other] = await Promise.all([provision(asha, "Tulsi"), provision(ravi, "Other")]);
    const admin = adminClient();
    const customers = await admin.from("customers").insert([
      { tenant_id: tulsi, full_name: "Meena Rao", phone_e164: "+919800000001" },
      { tenant_id: tulsi, full_name: "Kiran Das" },
      { tenant_id: other, full_name: "Not Tulsi's" },
    ]);
    if (customers.error) throw customers.error;
    const path = `${tulsi}/core/customers/${randomUUID()}/${randomUUID()}.pdf`;
    const stored = await admin.storage
      .from("tenant-files")
      .upload(path, PDF, { contentType: "application/pdf" });
    if (stored.error) throw stored.error;
    const file = await admin
      .from("files")
      .insert({
        tenant_id: tulsi,
        bucket: "tenant-files",
        path,
        original_name: "Consent form.pdf",
        mime: "application/pdf",
        size_bytes: PDF.length,
        created_at: new Date(Date.now() - 60_000).toISOString(),
      })
      .select("id")
      .single();
    if (file.error) throw file.error;
    fileId = file.data.id;
  }, 60_000);

  it("asks for an export, once at a time", async () => {
    const asked = await call(requestExport, "/api/v1/data-exports", {
      token: asha.token,
      tenantId: tulsi,
      method: "POST",
    });
    expect(asked.status).toBe(202);
    exportId = asked.json.id as string;

    const again = await call(requestExport, "/api/v1/data-exports", {
      token: asha.token,
      tenantId: tulsi,
      method: "POST",
    });
    expect(again.status).toBe(409);
    expect(again.json.error?.code).toBe("CONFLICT");

    const listed = await call(listExports, "/api/v1/data-exports", {
      token: asha.token,
      tenantId: tulsi,
    });
    expect(listed.status).toBe(200);
    expect((listed.json.exports as { id: string; status: string }[])[0]).toMatchObject({
      id: exportId,
      status: "requested",
    });
  });

  it("is not another business's to see", async () => {
    const theirs = await call(listExports, "/api/v1/data-exports", {
      token: ravi.token,
      tenantId: tulsi,
    });
    expect(theirs.status).toBe(403);
  });

  it("the job writes it, and the owner downloads Tulsi's data only", async () => {
    const run = await runDataExports({ budgetMs: 60_000 });
    expect(run.finished).toBeGreaterThanOrEqual(1);

    const listed = await call(listExports, "/api/v1/data-exports", {
      token: asha.token,
      tenantId: tulsi,
    });
    const [ready] = listed.json.exports as {
      id: string;
      status: string;
      parts: { number: number; sizeBytes: number }[];
      summary: { rows: number; files: number; missingFiles: number };
    }[];
    expect(ready).toMatchObject({ id: exportId, status: "ready" });
    expect(ready!.parts).toHaveLength(1);
    expect(ready!.summary).toMatchObject({ files: 1, missingFiles: 0 });

    const link = await call(downloadPart, `/api/v1/data-exports/${exportId}/parts/1`, {
      token: asha.token,
      tenantId: tulsi,
      params: { id: exportId, part: "1" },
    });
    expect(link.status).toBe(302);
    expect(link.headers.get("cache-control")).toBe("private, no-store");
    const zip = await fetch(link.headers.get("location")!);
    expect(zip.status).toBe(200);
    expect(zip.headers.get("content-disposition")).toContain(`makerzone-${slug("export-tulsi")}-`);
    const bytes = new Uint8Array(await zip.arrayBuffer());
    expect(bytes.length).toBe(ready!.parts[0]!.sizeBytes);

    const files = unzipSync(bytes);
    expect(Object.keys(files)).toEqual(
      expect.arrayContaining([
        "README.txt",
        "business.json",
        "team.csv",
        "csv/customers.csv",
        "json/customers.json",
        "csv/files.csv",
        "manifest.json",
        `files/${fileId}-Consent form.pdf`,
      ]),
    );
    expect(Object.keys(files).some((name) => name.includes("customer_sessions"))).toBe(false);

    const customers = JSON.parse(text(files["json/customers.json"])) as { full_name: string }[];
    expect(customers.map((c) => c.full_name).sort()).toEqual(["Kiran Das", "Meena Rao"]);
    // Spreadsheets don't run it as a formula; the JSON has it exactly.
    expect(text(files["csv/customers.csv"])).toContain("'+919800000001");
    expect(text(files["json/customers.json"])).toContain('"+919800000001"');
    expect(text(files["team.csv"])).toContain(asha.email);
    expect(text(files[`files/${fileId}-Consent form.pdf`])).toBe(text(PDF));
    expect(JSON.parse(text(files["business.json"]))).toMatchObject({ id: tulsi });

    const manifest = JSON.parse(text(files["manifest.json"])) as {
      parts: number;
      tables: { name: string; rows: number }[];
      left_out: { name: string }[];
    };
    expect(manifest.parts).toBe(1);
    expect(manifest.tables.find((t) => t.name === "customers")?.rows).toBe(2);
    expect(manifest.left_out.map((t) => t.name)).toContain("tenant_payment_accounts");
  }, 120_000);

  it("only owners download", async () => {
    const theirs = await call(downloadPart, `/api/v1/data-exports/${exportId}/parts/1`, {
      token: ravi.token,
      tenantId: tulsi,
      params: { id: exportId, part: "1" },
    });
    expect(theirs.status).toBe(403);
    const missing = await call(downloadPart, `/api/v1/data-exports/${exportId}/parts/2`, {
      token: asha.token,
      tenantId: tulsi,
      params: { id: exportId, part: "2" },
    });
    expect(missing.status).toBe(404);
  });
});
