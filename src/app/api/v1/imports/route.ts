// /api/v1/imports (§8.E): customers, services and opening stock from CSV or Excel.
//   GET   the latest imports (core.import_export.view)
//   POST  multipart/form-data { entity: customers|services|opening_stock, file }:
//         reads and checks the file and stores it as an import waiting to run
//         (201): the preview, with every problem by row. Nothing is imported
//         yet: POST /api/v1/imports/{id}/commit runs it. core.import_export.create
//         and the right to create those records (checked again by the
//         database); opening stock needs the Inventory module and
//         inventory.stock.create (each row, its warehouse's branch).
import { AppError } from "@/lib/errors";
import { route } from "@/lib/http";
import { IMPORT_MAX_BYTES, importEntitySchema } from "@/modules/core";
import { checkImportFile, listImportJobs } from "@/modules/core/server";
import { getRequestContext, requireAccess } from "@/modules/tenants/server";

const fileProblem = (message: string) =>
  new AppError("VALIDATION_FAILED", { message, details: { issues: [{ path: "file", message }] } });

export const GET = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.import_export.view" });
    return listImportJobs(ctx.client, ctx.tenant.id);
  },
  { name: "/api/v1/imports" },
);

export const POST = route(
  async (request) => {
    const ctx = await getRequestContext(request);
    requireAccess(ctx, { module: "core", permission: "core.import_export.create" });
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw fileProblem("Send the file as multipart/form-data.");
    }
    const parsed = importEntitySchema.safeParse(form.get("entity"));
    if (!parsed.success) {
      throw new AppError("VALIDATION_FAILED", {
        message: "Choose what to import.",
        details: { issues: [{ path: "entity", message: "Choose what to import." }] },
      });
    }
    if (parsed.data === "opening_stock") {
      requireAccess(ctx, { module: "inventory", permission: "inventory.stock.create" });
    }
    const file = form.get("file");
    if (!(file instanceof File)) throw fileProblem("Choose a file.");
    if (file.size > IMPORT_MAX_BYTES) throw fileProblem("The file must be at most 4 MB.");
    const job = await checkImportFile(ctx.client, ctx.tenant.id, {
      entity: parsed.data,
      fileName: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
    return Response.json(job, { status: 201 });
  },
  { name: "/api/v1/imports" },
);
