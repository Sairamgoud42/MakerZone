// The business named in ?business= on the sign-in pages (Task 12.5): its
// public site, for its name, logo and colour. Null for anything else, and when
// the lookup fails (the plain sign-in page still works).
import "server-only";

import { slugSchema } from "@/modules/tenants";
import { findSiteBySlug, type PublicSite } from "@/modules/tenants/server";

export async function brandedBusiness(value: unknown): Promise<PublicSite | null> {
  const slug = slugSchema.safeParse(value);
  if (!slug.success) return null;
  try {
    return await findSiteBySlug(slug.data);
  } catch {
    return null;
  }
}
