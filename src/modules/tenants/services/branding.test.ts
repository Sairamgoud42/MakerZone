import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { isAppError } from "@/lib/errors";
import type { Database } from "@/types/database";

import {
  downloadBrandingImage,
  emailLogoUrl,
  getAuthEmailBranding,
  getBranding,
  getEmailBranding,
  readPublicBrandingImage,
  removeBrandingFile,
  setBrandingFile,
  updateBrandingSettings,
} from "./branding";

const admin = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdminClient: () => admin.client }));
vi.mock("@/lib/env/public", () => ({
  publicEnv: { NEXT_PUBLIC_APP_URL: "https://app.makerzone.in" },
}));

const brandingRow = {
  app_name: "Glow",
  primary_colour: "#e11d48",
  secondary_colour: null,
  theme: "dark",
  email_from_name: "Glow Studio",
  invoice_footer: null,
  logo_file_id: "f-logo",
  favicon_file_id: null,
};
const logoFile = {
  id: "f-logo",
  path: "t-1/branding/logo/a.png",
  mime: "image/png",
  size_bytes: 2048,
};

function client({
  row = brandingRow as unknown,
  files = [logoFile] as unknown[],
  rpc = { data: null as unknown, error: null as unknown },
  download = {
    data: new Blob([new Uint8Array([137, 80, 78, 71])]) as Blob | null,
    error: null as unknown,
  },
} = {}) {
  const createSignedUrls = vi.fn(async (paths: string[]) => ({
    data: paths.map((path) => ({ path, signedUrl: `https://storage.test/${path}?token=x` })),
    error: null,
  }));
  const downloadFn = vi.fn().mockResolvedValue(download);
  const from = vi.fn((table: string) => {
    if (table === "tenant_branding") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
      };
    }
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: files, error: null }),
    };
    return query;
  });
  const rpcFn = vi.fn().mockResolvedValue(rpc);
  return {
    from,
    rpc: rpcFn,
    createSignedUrls,
    download: downloadFn,
    client: {
      from,
      rpc: rpcFn,
      storage: { from: vi.fn(() => ({ createSignedUrls, download: downloadFn })) },
    } as unknown as SupabaseClient<Database>,
  };
}

describe("getBranding", () => {
  it("returns the fields and signs the image URLs", async () => {
    const c = client();
    const branding = await getBranding(c.client, "t-1");
    expect(c.createSignedUrls).toHaveBeenCalledWith(["t-1/branding/logo/a.png"], 3600);
    expect(branding).toEqual({
      appName: "Glow",
      primaryColour: "#e11d48",
      secondaryColour: null,
      theme: "dark",
      emailFromName: "Glow Studio",
      invoiceFooter: null,
      logo: {
        fileId: "f-logo",
        path: "t-1/branding/logo/a.png",
        mime: "image/png",
        sizeBytes: 2048,
        url: "https://storage.test/t-1/branding/logo/a.png?token=x",
      },
      favicon: null,
    });
  });

  it("skips files and signing when there are no images", async () => {
    const c = client({ row: { ...brandingRow, logo_file_id: null } });
    const branding = await getBranding(c.client, "t-1");
    expect(c.from).toHaveBeenCalledTimes(1);
    expect(branding.logo).toBeNull();
  });

  it("is NOT_FOUND without a branding row", async () => {
    await expect(getBranding(client({ row: null }).client, "t-1")).rejects.toSatisfy(
      (error: unknown) => isAppError(error) && error.code === "NOT_FOUND",
    );
  });

  it("can leave the URLs unsigned (documents read the bytes)", async () => {
    const c = client();
    const branding = await getBranding(c.client, "t-1", { signUrls: false });
    expect(c.createSignedUrls).not.toHaveBeenCalled();
    expect(branding.logo).toMatchObject({ path: "t-1/branding/logo/a.png", url: null });
  });
});

describe("downloadBrandingImage", () => {
  const logo = { path: "t-1/branding/logo/a.png", mime: "image/png" };

  it("returns the image's bytes", async () => {
    const c = client();
    expect(await downloadBrandingImage(c.client, logo)).toEqual({
      data: new Uint8Array([137, 80, 78, 71]),
      mime: "image/png",
    });
    expect(c.download).toHaveBeenCalledWith("t-1/branding/logo/a.png");
  });

  it("is null when the image can't be read", async () => {
    const c = client({ download: { data: null, error: { message: "Object not found" } } });
    expect(await downloadBrandingImage(c.client, logo)).toBeNull();
  });
});

describe("writes", () => {
  it("sends every settings field to update_tenant_branding", async () => {
    const c = client();
    await updateBrandingSettings(c.client, "t-1", {
      appName: null,
      primaryColour: "#aabbcc",
      secondaryColour: null,
      theme: "system",
      emailFromName: "Glow",
      invoiceFooter: "Thanks!",
    });
    expect(c.rpc).toHaveBeenCalledWith("update_tenant_branding", {
      p_tenant_id: "t-1",
      p_changes: {
        app_name: null,
        primary_colour: "#aabbcc",
        secondary_colour: null,
        theme: "system",
        email_from_name: "Glow",
        invoice_footer: "Thanks!",
      },
    });
  });

  it("attaches a file and returns its id", async () => {
    const c = client({ rpc: { data: "f-new", error: null } });
    expect(await setBrandingFile(c.client, "t-1", "logo", "t-1/branding/logo/b.png")).toBe("f-new");
    expect(c.rpc).toHaveBeenCalledWith("set_branding_file", {
      p_tenant_id: "t-1",
      p_kind: "logo",
      p_path: "t-1/branding/logo/b.png",
    });
  });

  it("turns the database's reason into a sentence", async () => {
    const c = client({
      rpc: { data: null, error: { code: "22023", message: "the image must be at most 1 MB" } },
    });
    await expect(setBrandingFile(c.client, "t-1", "logo", "x")).rejects.toSatisfy(
      (error: unknown) =>
        isAppError(error) &&
        error.code === "VALIDATION_FAILED" &&
        error.message === "The image must be at most 1 MB.",
    );
  });

  it.each([
    ["P0002", "NOT_FOUND"],
    ["42501", "FORBIDDEN"],
    ["MZ005", "FORBIDDEN"],
  ])("maps %s to %s", async (code, expected) => {
    const c = client({ rpc: { data: null, error: { code, message: "no" } } });
    await expect(removeBrandingFile(c.client, "t-1", "favicon")).rejects.toSatisfy(
      (error: unknown) => isAppError(error) && error.code === expected,
    );
  });
});

// ── White label (Task 12.5) ─────────────────────────────────────────────────

const emailRow = {
  tenant_id: "t-1",
  slug: "glow",
  name: "Glow",
  email_from_name: "Glow Studio",
  primary_colour: "#e11d48",
  logo_version: "0123456789ab",
};
const emailBranding = {
  tenantId: "t-1",
  slug: "glow",
  name: "Glow",
  emailFromName: "Glow Studio",
  primaryColour: "#e11d48",
  logoVersion: "0123456789ab",
};

describe("readPublicBrandingImage", () => {
  it("streams the current image of an active business, with its version", async () => {
    const c = client({
      rpc: {
        data: { path: logoFile.path, mime: "image/png", version: "0123456789ab" },
        error: null,
      },
    });
    admin.client = c.client;
    const image = await readPublicBrandingImage("glow", "logo");
    expect(c.rpc).toHaveBeenCalledWith("branding_image", { p_slug: "glow", p_kind: "logo" });
    expect(c.download).toHaveBeenCalledWith(logoFile.path);
    expect(image).toEqual({
      data: new Uint8Array([137, 80, 78, 71]),
      mime: "image/png",
      version: "0123456789ab",
    });
  });

  it("is null without an image, or when storage has lost it", async () => {
    admin.client = client().client;
    await expect(readPublicBrandingImage("glow", "favicon")).resolves.toBeNull();
    admin.client = client({
      rpc: { data: { path: logoFile.path, mime: "image/png", version: "v" }, error: null },
      download: { data: null, error: { message: "Object not found" } },
    }).client;
    await expect(readPublicBrandingImage("glow", "logo")).resolves.toBeNull();
  });
});

describe("getEmailBranding / getAuthEmailBranding", () => {
  it("reads a business's email branding", async () => {
    const c = client({ rpc: { data: emailRow, error: null } });
    admin.client = c.client;
    await expect(getEmailBranding("t-1")).resolves.toEqual(emailBranding);
    expect(c.rpc).toHaveBeenCalledWith("email_branding", { p_tenant_id: "t-1" });
  });

  it("reads it for an auth email only through the membership check", async () => {
    const c = client({ rpc: { data: emailRow, error: null } });
    admin.client = c.client;
    await expect(getAuthEmailBranding("glow", "u-1")).resolves.toEqual(emailBranding);
    expect(c.rpc).toHaveBeenCalledWith("auth_email_branding", { p_slug: "glow", p_user_id: "u-1" });
    admin.client = client().client;
    await expect(getAuthEmailBranding("glow", "u-2")).resolves.toBeNull();
  });
});

describe("emailLogoUrl", () => {
  it("is the logo's absolute address, or null without one", () => {
    expect(emailLogoUrl(emailBranding)).toBe(
      "https://app.makerzone.in/api/branding/glow/logo?v=0123456789ab",
    );
    expect(emailLogoUrl({ slug: "glow", logoVersion: null })).toBeNull();
  });
});
