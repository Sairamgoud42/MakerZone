// GET /api/branding/{slug}/{kind}?v={version} (Task 12.5): an active
// business's logo or favicon, for its site, its team sign-in page and its
// emails. Anyone, on any of our hosts; 404 without one. The images stay in
// the private bucket and are streamed from here. With the current version
// (from the public site) the answer is cached for a year; without it, or
// with an old one, for 5 minutes.
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { route } from "@/lib/http";
import { brandingFileKindSchema } from "@/modules/tenants";
import { readPublicBrandingImage } from "@/modules/tenants/server";

const paramsSchema = z.object({
  slug: z.string().min(1).max(63),
  kind: brandingFileKindSchema,
});

export const GET = route(
  async (request, context: RouteContext<"/api/branding/[slug]/[kind]">) => {
    const params = paramsSchema.safeParse(await context.params);
    if (!params.success) throw new AppError("NOT_FOUND");
    const image = await readPublicBrandingImage(params.data.slug, params.data.kind);
    if (!image) throw new AppError("NOT_FOUND");
    const current = new URL(request.url).searchParams.get("v") === image.version;
    return new Response(new Uint8Array(image.data), {
      headers: {
        "content-type": image.mime,
        "cache-control": current ? "public, max-age=31536000, immutable" : "public, max-age=300",
        // Shown on other hosts and in email clients.
        "cross-origin-resource-policy": "cross-origin",
        "x-content-type-options": "nosniff",
      },
    });
  },
  { name: "/api/branding/[slug]/[kind]", quiet: true },
);
