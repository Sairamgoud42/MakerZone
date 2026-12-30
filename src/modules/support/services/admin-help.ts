/**
 * Managing the help centre (Task 12.3): platform admins with MFA, through the
 * admin_* functions (audited). After a change, expire HELP_CENTRE_TAG
 * (updateTag in a Server Action, revalidateTag in a Route Handler).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";

import type {
  AdminHelp,
  AdminHelpArticle,
  FaqInput,
  HelpArticleInput,
  HelpCategoryInput,
} from "../help";
import { helpError } from "./errors";
import { adminHelpArticleSchema, adminHelpSchema } from "./help-parse";
import { parse } from "./parse";

type Client = SupabaseClient<Database>;

/** Everything, drafts too; articles without their bodies. */
export async function adminListHelp(client: Client): Promise<AdminHelp> {
  const { data, error } = await client.rpc("admin_list_help");
  if (error) throw helpError(error);
  return parse(adminHelpSchema, data, "admin_list_help");
}

export async function adminGetHelpArticle(client: Client, id: string): Promise<AdminHelpArticle> {
  const { data, error } = await client.rpc("admin_help_article", { p_id: id });
  if (error) throw helpError(error);
  return parse(adminHelpArticleSchema, data, "admin_help_article");
}

/** Creates without an id. Returns the id. */
export async function adminSaveHelpCategory(
  client: Client,
  input: HelpCategoryInput,
  id?: string,
): Promise<string> {
  const { data, error } = await client.rpc("admin_save_help_category", {
    p_data: {
      slug: input.slug,
      name: input.name,
      description: input.description ?? null,
      sort: input.sort,
    },
    p_id: id,
  });
  if (error) throw helpError(error);
  return data;
}

/** Refused (CONFLICT) while articles are in it; its questions stay, without a category. */
export async function adminDeleteHelpCategory(client: Client, id: string): Promise<void> {
  const { error } = await client.rpc("admin_delete_help_category", { p_id: id });
  if (error) throw helpError(error);
}

/** Creates without an id. Publishing the first time dates it. Returns the id. */
export async function adminSaveHelpArticle(
  client: Client,
  input: HelpArticleInput,
  id?: string,
): Promise<string> {
  const { data, error } = await client.rpc("admin_save_help_article", {
    p_data: {
      category_id: input.categoryId,
      slug: input.slug,
      title: input.title,
      summary: input.summary ?? null,
      body: input.body,
      status: input.status,
      topics: input.topics,
      sort: input.sort,
    },
    p_id: id,
  });
  if (error) throw helpError(error);
  return data;
}

export async function adminDeleteHelpArticle(client: Client, id: string): Promise<void> {
  const { error } = await client.rpc("admin_delete_help_article", { p_id: id });
  if (error) throw helpError(error);
}

/** Creates without an id. Returns the id. */
export async function adminSaveFaq(client: Client, input: FaqInput, id?: string): Promise<string> {
  const { data, error } = await client.rpc("admin_save_faq", {
    p_data: {
      category_id: input.categoryId,
      question: input.question,
      answer: input.answer,
      status: input.status,
      topics: input.topics,
      sort: input.sort,
    },
    p_id: id,
  });
  if (error) throw helpError(error);
  return data;
}

export async function adminDeleteFaq(client: Client, id: string): Promise<void> {
  const { error } = await client.rpc("admin_delete_faq", { p_id: id });
  if (error) throw helpError(error);
}
