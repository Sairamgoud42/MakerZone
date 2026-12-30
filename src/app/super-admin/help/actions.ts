"use server";

// The help centre from the admin portal (Task 12.3). Same services as
// /api/v1/admin/help; any platform admin with MFA; audited. Each change
// expires the cached help centre so it shows at once.
import { refresh, updateTag } from "next/cache";
import { z } from "zod";

import { runAction, type ActionResult } from "@/lib/http";
import { faqInputSchema, helpArticleInputSchema, helpCategoryInputSchema } from "@/modules/support";
import {
  HELP_CENTRE_TAG,
  adminDeleteFaq,
  adminDeleteHelpArticle,
  adminDeleteHelpCategory,
  adminSaveFaq,
  adminSaveHelpArticle,
  adminSaveHelpCategory,
} from "@/modules/support/server";

import { requireAdminAction } from "../_lib/require-admin-action";

const optionalId = z.uuid().nullable();
const id = z.uuid();

const changed = () => {
  updateTag(HELP_CENTRE_TAG);
  refresh();
};

/** Creates when id is null. */
export async function saveHelpArticleAction(
  articleId: string | null,
  values: unknown,
): Promise<ActionResult<{ id: string }>> {
  return runAction("admin.help.article.save", async () => {
    const ctx = await requireAdminAction();
    const saved = await adminSaveHelpArticle(
      ctx.client,
      helpArticleInputSchema.parse(values),
      optionalId.parse(articleId) ?? undefined,
    );
    changed();
    return { id: saved };
  });
}

export async function deleteHelpArticleAction(articleId: string): Promise<ActionResult> {
  return runAction("admin.help.article.delete", async () => {
    const ctx = await requireAdminAction();
    await adminDeleteHelpArticle(ctx.client, id.parse(articleId));
    changed();
    return undefined;
  });
}

/** Creates when id is null. */
export async function saveFaqAction(
  faqId: string | null,
  values: unknown,
): Promise<ActionResult<{ id: string }>> {
  return runAction("admin.help.faq.save", async () => {
    const ctx = await requireAdminAction();
    const saved = await adminSaveFaq(
      ctx.client,
      faqInputSchema.parse(values),
      optionalId.parse(faqId) ?? undefined,
    );
    changed();
    return { id: saved };
  });
}

export async function deleteFaqAction(faqId: string): Promise<ActionResult> {
  return runAction("admin.help.faq.delete", async () => {
    const ctx = await requireAdminAction();
    await adminDeleteFaq(ctx.client, id.parse(faqId));
    changed();
    return undefined;
  });
}

/** Creates when id is null. */
export async function saveHelpCategoryAction(
  categoryId: string | null,
  values: unknown,
): Promise<ActionResult<{ id: string }>> {
  return runAction("admin.help.category.save", async () => {
    const ctx = await requireAdminAction();
    const saved = await adminSaveHelpCategory(
      ctx.client,
      helpCategoryInputSchema.parse(values),
      optionalId.parse(categoryId) ?? undefined,
    );
    changed();
    return { id: saved };
  });
}

export async function deleteHelpCategoryAction(categoryId: string): Promise<ActionResult> {
  return runAction("admin.help.category.delete", async () => {
    const ctx = await requireAdminAction();
    await adminDeleteHelpCategory(ctx.client, id.parse(categoryId));
    changed();
    return undefined;
  });
}
