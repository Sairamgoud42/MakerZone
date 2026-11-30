// GET /api/v1/tenants/slug-availability?slug=… : is this workspace address free?
// For the onboarding form (§8.A step 9). Signed-in users only.
import { z } from "zod";

import { parseQuery, route } from "@/lib/http";
import { createAuthenticatedClient } from "@/lib/supabase/request";
import { checkSlugAvailability } from "@/modules/tenants/server";

const querySchema = z.object({ slug: z.string().max(100) });

export const GET = route(
  async (request) => {
    const { client } = await createAuthenticatedClient(request);
    const { slug } = parseQuery(request, querySchema);
    return Response.json(await checkSlugAvailability(client, slug), {
      headers: { "cache-control": "no-store" },
    });
  },
  { name: "/api/v1/tenants/slug-availability" },
);
