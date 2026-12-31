import type { SupabaseClient } from "@supabase/supabase-js";
import { unzipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/types/database";

import { runDataExports, startDataExportSoon, type ExportJobDeps } from "./export-job";

const log = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }));
const after = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logger", () => ({ logger: log }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: vi.fn() }));
vi.mock("next/server", () => ({ after }));

const TENANT = "t-1";
const ID = "x-1";
type Row = Record<string, unknown>;
interface Part {
  path: string;
  size_bytes: number;
}
interface StoredFile {
  id: string;
  created_at: string;
  source: "file" | "support";
  bucket: string;
  path: string;
  name: string | null;
  mime: string;
}

const PLAN = {
  tenant_id: TENANT,
  requested_at: "2027-01-17T09:00:00+00:00",
  business: { id: TENANT, slug: "glow", display_name: "Glow Salon", pan: null },
  team: [
    {
      user_id: "u1",
      name: "Asha",
      email: "asha@example.com",
      phone: null,
      status: "active",
      is_owner: true,
      all_branches: true,
      joined_at: null,
      roles: ["Owner"],
    },
  ],
  tables: [
    { name: "customers", rows: 3, note: "customers", columns: ["id", "full_name"] },
    { name: "invoices", rows: 0, note: "invoices", columns: ["id", "total"] },
  ],
  left_out: [{ name: "customer_sessions", note: "customer portal sign-ins" }],
};

/** The job's database functions over rows in memory (their rules are tested in pgTAP 098). */
function fakeDatabase({
  tables = {
    customers: [
      { id: "c1", full_name: "Ravi" },
      { id: "c2", full_name: "Meena" },
      { id: "c3", full_name: "Kiran" },
    ],
  } as Record<string, Row[]>,
  files = [] as StoredFile[],
  expired = [] as { id: string; paths: string[] }[],
  failRows = false,
  failStatus = "processing",
  tick = () => {},
} = {}) {
  const state = {
    queued: true,
    progress: {} as unknown,
    parts: [] as Part[],
    attempts: 0,
    saved: [] as { progress: Record<string, unknown>; parts: Part[]; lock: number }[],
    completed: null as null | { parts: Part[]; summary: Record<string, unknown> },
    failed: [] as string[],
  };
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    tick();
    switch (fn) {
      case "expire_data_exports":
        return { data: expired, error: null };
      case "claim_data_export":
        if (!state.queued) return { data: null, error: null };
        state.queued = false;
        state.attempts += 1;
        return {
          data: {
            id: ID,
            tenant_id: TENANT,
            requested_at: PLAN.requested_at,
            attempts: state.attempts,
            progress: state.progress,
            parts: state.parts,
          },
          error: null,
        };
      case "data_export_plan":
        return { data: PLAN, error: null };
      case "data_export_rows": {
        if (failRows) return { data: null, error: { code: "57014", message: "statement timeout" } };
        const all = [...(tables[String(args.p_table)] ?? [])].sort((a, b) =>
          String(a.id).localeCompare(String(b.id)),
        );
        const from = (args.p_after as { id?: string } | undefined)?.id;
        const rest = from ? all.filter((r) => String(r.id) > from) : all;
        const page = rest.slice(0, Number(args.p_limit));
        const full = page.length === Number(args.p_limit);
        return { data: { rows: page, after: full ? { id: page.at(-1)!.id } : null }, error: null };
      }
      case "data_export_files": {
        const from = args.p_after_id as string | undefined;
        const index = from ? files.findIndex((f) => f.id === from) + 1 : 0;
        return { data: files.slice(index, index + Number(args.p_limit)), error: null };
      }
      case "save_data_export_progress":
        state.progress = args.p_progress;
        state.parts = args.p_parts as Part[];
        state.saved.push({
          progress: args.p_progress as Record<string, unknown>,
          parts: args.p_parts as Part[],
          lock: Number(args.p_lock_seconds),
        });
        // A handover puts it back in the queue.
        if (args.p_lock_seconds === 0) {
          state.queued = true;
          state.attempts = 0;
        }
        return { data: null, error: null };
      case "complete_data_export":
        state.completed = {
          parts: args.p_parts as Part[],
          summary: args.p_summary as Record<string, unknown>,
        };
        return { data: null, error: null };
      case "fail_data_export":
        state.failed.push(String(args.p_error));
        return { data: failStatus, error: null };
      default:
        throw new Error(`unexpected rpc ${fn}`);
    }
  });
  return { rpc, state, client: { rpc } as unknown as SupabaseClient<Database> };
}

function deps(
  client: SupabaseClient<Database>,
  stored: Record<string, Uint8Array> = {},
  clock = { now: 0 },
) {
  const uploads = new Map<string, Uint8Array>();
  const value: ExportJobDeps = {
    client,
    download: vi.fn(async (_bucket: string, path: string) => stored[path] ?? null),
    upload: vi.fn(async (path: string, bytes: Uint8Array) => {
      uploads.set(path, bytes);
    }),
    remove: vi.fn(async () => {}),
    now: () => clock.now,
  };
  return { deps: value, uploads };
}

const text = (bytes: Uint8Array | undefined) =>
  new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
/** Every part's files, by name; a name in two parts is an error. */
function contents(uploads: Map<string, Uint8Array>): Record<string, Uint8Array> {
  const all: Record<string, Uint8Array> = {};
  for (const bytes of uploads.values()) {
    for (const [name, data] of Object.entries(unzipSync(bytes))) {
      if (all[name]) throw new Error(`${name} is in two parts`);
      all[name] = data;
    }
  }
  return all;
}

const PDF = new TextEncoder().encode("%PDF-1.4 report");
const FILES: StoredFile[] = [
  {
    id: "f1",
    created_at: "2027-01-10T00:00:00+00:00",
    source: "file",
    bucket: "tenant-files",
    path: "t-1/core/customers/c1/a.pdf",
    name: "Report.pdf",
    mime: "application/pdf",
  },
  {
    id: "f2",
    created_at: "2027-01-11T00:00:00+00:00",
    source: "support",
    bucket: "tenant-files",
    path: "t-1/support/k/b.png",
    name: "shot.png",
    mime: "image/png",
  },
];

beforeEach(() => {
  log.warn.mockReset();
  log.error.mockReset();
});

describe("the data export job", () => {
  it("writes the whole export in one part and marks it ready", async () => {
    const db = fakeDatabase({ files: FILES });
    const { deps: d, uploads } = deps(db.client, { [FILES[0]!.path]: PDF });

    await expect(runDataExports({ deps: d })).resolves.toEqual({
      finished: 1,
      continuing: 0,
      retrying: 0,
      failed: 0,
      expired: 0,
    });

    expect([...uploads.keys()]).toEqual([`${TENANT}/${ID}/part-1.zip`]);
    const files = contents(uploads);
    expect(Object.keys(files).sort()).toEqual([
      "README.txt",
      "business.json",
      "csv/customers.csv",
      "csv/invoices.csv",
      "files/f1-Report.pdf",
      "json/customers.json",
      "json/invoices.json",
      "manifest.json",
      "team.csv",
      "team.json",
    ]);
    expect(text(files["csv/customers.csv"])).toBe(
      "\uFEFFid,full_name\r\nc1,Ravi\r\nc2,Meena\r\nc3,Kiran\r\n",
    );
    expect(text(files["csv/invoices.csv"])).toBe("\uFEFFid,total\r\n");
    expect(JSON.parse(text(files["json/customers.json"]))).toHaveLength(3);
    expect(text(files["files/f1-Report.pdf"])).toBe("%PDF-1.4 report");
    expect(text(files["team.csv"])).toContain("asha@example.com");
    expect(JSON.parse(text(files["business.json"]))).toMatchObject({ slug: "glow" });

    const manifest = JSON.parse(text(files["manifest.json"]));
    expect(manifest).toMatchObject({
      business: { id: TENANT, slug: "glow", name: "Glow Salon" },
      parts: 1,
      team: 1,
      tables: [
        { name: "customers", rows: 3 },
        { name: "invoices", rows: 0 },
      ],
      // The support attachment's stored copy is gone.
      files: { included: 1, missing: 1, missing_examples: ["support/f2-shot.png"] },
      left_out: [{ name: "customer_sessions", why: "customer portal sign-ins" }],
    });

    expect(db.state.completed).toEqual({
      parts: [
        { path: `${TENANT}/${ID}/part-1.zip`, size_bytes: uploads.values().next().value!.length },
      ],
      summary: {
        tables: 1,
        rows: 3,
        files: 1,
        missing_files: 1,
        bytes: uploads.values().next().value!.length,
      },
    });
    expect(db.state.saved).toEqual([]);
  });

  it("continues a big table in numbered files", async () => {
    const db = fakeDatabase();
    const { deps: d, uploads } = deps(db.client);
    await runDataExports({ deps: d, limits: { chunkRows: 2, pageRows: 1 } });
    const files = contents(uploads);
    expect(text(files["csv/customers.csv"])).toBe("\uFEFFid,full_name\r\nc1,Ravi\r\nc2,Meena\r\n");
    expect(text(files["csv/customers-2.csv"])).toBe("\uFEFFid,full_name\r\nc3,Kiran\r\n");
    expect(files["csv/customers-3.csv"]).toBeUndefined();
    expect(JSON.parse(text(files["manifest.json"])).tables[0]).toMatchObject({ rows: 3 });
  });

  it("cuts parts before they pass the limit, saving where it got to with each", async () => {
    const db = fakeDatabase({ files: FILES });
    const big = new Uint8Array(3000).map((_, i) => (i * 7919) % 251);
    const { deps: d, uploads } = deps(db.client, {
      [FILES[0]!.path]: big,
      [FILES[1]!.path]: big,
    });
    await runDataExports({ deps: d, limits: { partBytes: 4000 } });

    expect(uploads.size).toBeGreaterThan(1);
    expect(db.state.saved.length).toBe(uploads.size - 1);
    expect(db.state.saved.every((s) => s.lock === 600)).toBe(true);
    // Every file once, across the parts; the manifest, last, counts them.
    const files = contents(uploads);
    expect(files["files/f1-Report.pdf"]).toHaveLength(3000);
    expect(files["support/f2-shot.png"]).toHaveLength(3000);
    const last = unzipSync([...uploads.values()].at(-1)!);
    expect(JSON.parse(text(last["manifest.json"])).parts).toBe(uploads.size);
    expect(db.state.completed?.parts.map((p) => p.path)).toEqual([...uploads.keys()]);
  });

  it("hands over when its time is up, and the next run carries on in a new part", async () => {
    const clock = { now: 0 };
    // Each database call takes 10 seconds.
    const db = fakeDatabase({ tick: () => (clock.now += 10_000) });
    const first = deps(db.client, {}, clock);
    await expect(runDataExports({ deps: first.deps, budgetMs: 35_000 })).resolves.toMatchObject({
      finished: 0,
      continuing: 1,
    });
    expect(db.state.completed).toBeNull();
    expect(db.state.saved).toHaveLength(1);
    expect(db.state.saved[0]).toMatchObject({
      lock: 0,
      parts: [{ path: `${TENANT}/${ID}/part-1.zip` }],
    });

    const second = deps(db.client, {}, clock);
    await expect(runDataExports({ deps: second.deps, budgetMs: 600_000 })).resolves.toMatchObject({
      finished: 1,
    });
    expect([...second.uploads.keys()]).toEqual([`${TENANT}/${ID}/part-2.zip`]);
    const files = contents(new Map([...first.uploads, ...second.uploads]));
    expect(Object.keys(files)).toEqual(
      expect.arrayContaining([
        "README.txt",
        "csv/customers.csv",
        "csv/invoices.csv",
        "manifest.json",
      ]),
    );
    expect(Object.keys(unzipSync(second.uploads.values().next().value!))).not.toContain(
      "README.txt",
    );
    expect(db.state.completed?.parts).toHaveLength(2);
  });

  it("records a failed run, to be tried again, without the details", async () => {
    const db = fakeDatabase({ failRows: true });
    const { deps: d, uploads } = deps(db.client);
    await expect(runDataExports({ deps: d })).resolves.toMatchObject({ retrying: 1, failed: 0 });
    expect(db.state.failed).toEqual([
      "The export could not be finished. Ask for a new one, and contact support if it fails again.",
    ]);
    expect(log.warn).toHaveBeenCalledWith(
      "data export run failed",
      expect.objectContaining({ data_request_id: ID }),
    );
    expect(uploads.size).toBe(0);
  });

  it("counts an export that has failed for good", async () => {
    const db = fakeDatabase({ failRows: true, failStatus: "failed" });
    await expect(runDataExports({ deps: deps(db.client).deps })).resolves.toMatchObject({
      failed: 1,
    });
  });

  it("deletes the files of expired exports first, logging any it couldn't", async () => {
    const db = fakeDatabase({
      expired: [
        { id: "old-1", paths: ["t-1/old-1/part-1.zip"] },
        { id: "old-2", paths: ["t-1/old-2/part-1.zip", "t-1/old-2/part-2.zip"] },
      ],
    });
    db.state.queued = false;
    const { deps: d } = deps(db.client);
    vi.mocked(d.remove).mockRejectedValueOnce(new Error("storage down"));
    await expect(runDataExports({ deps: d })).resolves.toMatchObject({ expired: 2, finished: 0 });
    expect(d.remove).toHaveBeenCalledWith(["t-1/old-2/part-1.zip", "t-1/old-2/part-2.zip"]);
    expect(log.error).toHaveBeenCalledWith(
      "data export files not deleted",
      expect.objectContaining({ data_request_id: "old-1", paths: ["t-1/old-1/part-1.zip"] }),
    );
  });

  it("starts after the response when an export is asked for", () => {
    startDataExportSoon();
    expect(after).toHaveBeenCalledWith(expect.any(Function));
  });
});
