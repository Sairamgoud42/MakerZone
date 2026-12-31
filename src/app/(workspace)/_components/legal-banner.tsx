import { logger } from "@/lib/logger";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getLegalStatus } from "@/modules/privacy/server";

import { LegalBannerView } from "./legal-banner-view";

/**
 * Above every workspace page while the signed-in user hasn't accepted the
 * current Terms of Service and Privacy Policy (Task 12.8): people who signed
 * up before them, and everyone after a new version. Not blocking: the
 * acceptance is recorded when they click. Reads the session, so it streams
 * inside <Suspense>.
 */
export async function LegalBanner() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) return null;
  const status = await getLegalStatus(supabase).catch((err: unknown) => {
    logger.warn("legal status unavailable", { err });
    return null;
  });
  return status?.needsAcceptance ? <LegalBannerView status={status} /> : null;
}
