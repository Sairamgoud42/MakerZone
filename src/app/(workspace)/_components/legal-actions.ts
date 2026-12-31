"use server";

// Accepting MakerZone's current Terms of Service and Privacy Policy from the
// workspace banner (Task 12.8). The database records it for the signed-in
// user, and refuses versions that aren't current (409).
import { runAction, type ActionResult } from "@/lib/http";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { acceptLegalSchema } from "@/modules/privacy";
import { acceptLegalDocuments } from "@/modules/privacy/server";

export async function acceptLegalDocumentsAction(values: unknown): Promise<ActionResult> {
  return runAction("legal.accept", async () => {
    const versions = acceptLegalSchema.parse(values);
    await acceptLegalDocuments(await createSupabaseServerClient(), versions);
    return undefined;
  });
}
