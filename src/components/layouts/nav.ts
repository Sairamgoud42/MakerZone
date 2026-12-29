/** Links in an app shell's navigation (plain data: crosses from server to client). */
export interface NavLinkItem {
  label: string;
  href: string;
}

export interface NavGroup {
  key: string;
  title: string | null;
  links: readonly NavLinkItem[];
}

/**
 * The link for the page being viewed: the longest href the path is under, so
 * /invoices/new is "New bill" and not also "Invoices". `basePath` is a prefix
 * the proxy adds (the admin host serves /tenants from /super-admin/tenants):
 * the server may see it where the browser doesn't, so both drop it.
 */
export function activeHref(
  pathname: string,
  hrefs: readonly string[],
  basePath = "",
): string | null {
  const inBase = basePath && (pathname === basePath || pathname.startsWith(`${basePath}/`));
  const path = (inBase ? pathname.slice(basePath.length) : pathname) || "/";
  return hrefs
    .filter((href) => path === href || (href !== "/" && path.startsWith(`${href}/`)))
    .reduce<string | null>(
      (best, href) => (best && best.length >= href.length ? best : href),
      null,
    );
}
