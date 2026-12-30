"use server";

// Custom domains from the settings page (Task 12.4). Same guard and services
// as /api/v1/domains; the database checks again and audits.
import { refresh } from "next/cache";
import { z } from "zod";

import { serverEnv } from "@/lib/env/server";
import { publicEnv } from "@/lib/env/public";
import { runAction, type ActionResult } from "@/lib/http";
import { addDomainSchema, primaryDomainSchema } from "@/modules/tenants";
import {
  addCustomDomain,
  checkDomainNow,
  checkDomainSoon,
  getActionContext,
  invalidateHostCache,
  removeCustomDomain,
  requestDomainCheck,
  requireAccess,
  setPrimaryDomain,
} from "@/modules/tenants/server";

const MANAGE = { module: "business_admin", permission: "business_admin.settings.manage" } as const;
const idSchema = z.uuid({ error: "Choose a domain." });

export async function addDomainAction(values: unknown): Promise<ActionResult<{ id: string }>> {
  return runAction("domain.add", async () => {
    const ctx = await getActionContext();
    const { hostname } = addDomainSchema(publicEnv.NEXT_PUBLIC_PLATFORM_DOMAIN, {
      allowTest: serverEnv.NODE_ENV === "development",
    }).parse(values);
    requireAccess(ctx, { ...MANAGE, quota: { metric: "custom_domains" } });
    const id = await addCustomDomain(ctx.client, ctx.tenant.id, hostname);
    checkDomainSoon(id);
    refresh();
    return { id };
  });
}

export async function checkDomainAction(id: unknown): Promise<ActionResult> {
  return runAction("domain.check", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, MANAGE);
    const domainId = idSchema.parse(id);
    await requestDomainCheck(ctx.client, ctx.tenant.id, domainId);
    await checkDomainNow(domainId);
    refresh();
    return undefined;
  });
}

export async function setPrimaryDomainAction(values: unknown): Promise<ActionResult> {
  return runAction("domain.primary", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, MANAGE);
    const { domainId } = primaryDomainSchema.parse(values);
    await setPrimaryDomain(ctx.client, ctx.tenant.id, domainId);
    invalidateHostCache();
    refresh();
    return undefined;
  });
}

export async function removeDomainAction(id: unknown): Promise<ActionResult> {
  return runAction("domain.remove", async () => {
    const ctx = await getActionContext();
    requireAccess(ctx, MANAGE);
    const domainId = idSchema.parse(id);
    const status = await removeCustomDomain(ctx.client, ctx.tenant.id, domainId);
    invalidateHostCache();
    if (status === "removing") checkDomainSoon(domainId);
    refresh();
    return undefined;
  });
}
