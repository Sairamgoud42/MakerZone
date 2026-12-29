"use server";

// Two-step sign-in for the signed-in member (Task 11.9): add an authenticator
// app (QR code, then a code from it) or remove it. Supabase Auth keeps the
// factor; the cookie session becomes aal2 once a code is verified.
import { headers } from "next/headers";
import { refresh } from "next/cache";
import { z } from "zod";

import { AppError } from "@/lib/errors";
import { runAction, type ActionResult } from "@/lib/http";
import { requestMetaFromHeaders } from "@/lib/http/request-meta";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { totpCodeSchema } from "@/modules/auth";
import {
  removeTotp,
  startTotpEnrollment,
  verifyTotp,
  type TotpEnrollment,
} from "@/modules/auth/server";

async function session() {
  const client = await createSupabaseServerClient();
  const { data } = await client.auth.getClaims();
  if (!data?.claims.sub) throw new AppError("UNAUTHENTICATED");
  const email = typeof data.claims.email === "string" ? data.claims.email : undefined;
  return { client, subject: { userId: data.claims.sub, email } };
}

export async function startAuthenticatorSetupAction(): Promise<ActionResult<TotpEnrollment>> {
  return runAction("security.mfa.enroll", async () => {
    const { client } = await session();
    return startTotpEnrollment(client);
  });
}

export async function confirmAuthenticatorAction(values: unknown): Promise<ActionResult> {
  return runAction("security.mfa.confirm", async () => {
    const input = totpCodeSchema.parse(values);
    const { client, subject } = await session();
    await verifyTotp(client, input, subject, requestMetaFromHeaders(await headers()), {
      enrolling: true,
    });
    refresh();
    return undefined;
  });
}

export async function removeAuthenticatorAction(factorId: string): Promise<ActionResult> {
  return runAction("security.mfa.remove", async () => {
    const { client, subject } = await session();
    await removeTotp(
      client,
      z.uuid().parse(factorId),
      subject,
      requestMetaFromHeaders(await headers()),
    );
    refresh();
    return undefined;
  });
}
