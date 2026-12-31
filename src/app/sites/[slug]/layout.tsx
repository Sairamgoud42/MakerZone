// A business's own site (Task 12.5): browser tabs show the business, not us:
// its name in every title and its favicon, when it has one.
import type { Metadata } from "next";

import { brandingImagePath } from "@/modules/tenants";
import { findSiteBySlug } from "@/modules/tenants/server";

export async function generateMetadata({
  params,
}: LayoutProps<"/sites/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const site = await findSiteBySlug(slug);
  if (!site) return {};
  return {
    title: { default: site.displayName, template: `%s · ${site.displayName}` },
    description: null,
    // Without one of its own, the default stays.
    ...(site.faviconVersion && {
      icons: { icon: brandingImagePath(site.slug, "favicon", site.faviconVersion) },
    }),
  };
}

export default function SiteLayout({ children }: LayoutProps<"/sites/[slug]">) {
  return children;
}
