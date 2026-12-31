import { beforeEach, describe, expect, it, vi } from "vitest";

import { readPublicBrandingImage } from "@/modules/tenants/server";

import { GET } from "./route";

vi.mock("@/modules/tenants/server", () => ({ readPublicBrandingImage: vi.fn() }));

const PNG = new Uint8Array([137, 80, 78, 71]);
const get = (slug: string, kind: string, query = "") =>
  GET(new Request(`http://glow.localhost/api/branding/${slug}/${kind}${query}`), {
    params: Promise.resolve({ slug, kind }),
  });

beforeEach(() => {
  vi.mocked(readPublicBrandingImage).mockReset();
});

describe("GET /api/branding/[slug]/[kind]", () => {
  it("serves the current image for a year, to any site and email client", async () => {
    vi.mocked(readPublicBrandingImage).mockResolvedValue({
      data: PNG,
      mime: "image/png",
      version: "0123456789ab",
    });
    const res = await get("glow", "logo", "?v=0123456789ab");
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(readPublicBrandingImage).toHaveBeenCalledWith("glow", "logo");
  });

  it("serves the current image briefly for an old or missing version", async () => {
    vi.mocked(readPublicBrandingImage).mockResolvedValue({
      data: PNG,
      mime: "image/x-icon",
      version: "0123456789ab",
    });
    for (const query of ["?v=old", ""]) {
      const res = await get("glow", "favicon", query);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    }
  });

  it("is not found without an image, or for anything but a logo or favicon", async () => {
    vi.mocked(readPublicBrandingImage).mockResolvedValue(null);
    expect((await get("glow", "logo")).status).toBe(404);
    expect((await get("glow", "banner")).status).toBe(404);
    expect(readPublicBrandingImage).toHaveBeenCalledTimes(1);
  });
});
