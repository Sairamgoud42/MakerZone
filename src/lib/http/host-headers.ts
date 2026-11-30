/**
 * Request headers the proxy sets after resolving the Host header (§18.1).
 * Incoming copies are always removed first, so pages and routes can trust them.
 */
export const HOST_KIND_HEADER = "x-mz-host-kind";
/** The business whose public site this host is (tenant hosts only). */
export const SITE_TENANT_HEADER = "x-mz-site-tenant-id";
