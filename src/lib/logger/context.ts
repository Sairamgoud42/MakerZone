import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Per-request context, available to any code running inside the request
 * (services, repositories) without passing it around. Every log line written
 * during the request includes it.
 */
export interface RequestContext {
  requestId: string;
  method?: string;
  /** Route pattern or path, e.g. `/api/v1/appointments`. */
  route?: string;
  /** Set by the Guard once the tenant and user are known (Phase 3). */
  tenantId?: string;
  userId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/** Adds fields to the current request's context (e.g. tenantId after the membership check). */
export function updateRequestContext(fields: Partial<Omit<RequestContext, "requestId">>): void {
  const context = storage.getStore();
  if (context) Object.assign(context, fields);
}
