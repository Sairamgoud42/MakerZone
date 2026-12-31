"use server";

// Custom domains from the admin portal (Task 12.4). Same services as
// /api/v1/admin/domains; any platform admin with MFA. Removals are audited
// with the reason, which the business's owners are told.
import { refresh } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { adminRemoveDomainSchema } from "@/modules/tenants";
import {
  adminRemoveDomain,
  adminRequestDomainCheck,
  checkDomainNow,
  checkDomainSoon,
  invalidateHostCache,
} from "@/modules/tenants/server";

import { requireAdminAction } from "../_lib/require-admin-action";

const domainId = z.uuid();

export async function adminCheckDomainAction(id: string): Promise<ActionResult> {
  return runAction("admin.domain.check", async () => {
    const ctx = await requireAdminAction();
    const parsed = domainId.parse(id);
    await adminRequestDomainCheck(ctx.client, parsed);
    await checkDomainNow(parsed);
    refresh();
    return undefined;
  });
}

export async function adminRemoveDomainAction(id: string, values: unknown): Promise<ActionResult> {
  return runAction("admin.domain.remove", async () => {
    const ctx = await requireAdminAction();
    const parsed = domainId.parse(id);
    const { reason } = adminRemoveDomainSchema.parse(values);
    const status = await adminRemoveDomain(ctx.client, parsed, reason);
    invalidateHostCache();
    if (status === "removing") checkDomainSoon(parsed);
    refresh();
    return undefined;
  });
}
