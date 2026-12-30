/**
 * Helpers for the API integration suite (Task 3.10).
 *
 * Runs against a real local Supabase stack (Postgres + Auth + PostgREST):
 * CI starts it with `supabase start` and sets MZ_INTEGRATION=1 plus the local
 * URL and keys. Without them the suite is skipped (no Docker on dev machines).
 *
 * Route handlers are called directly with real Requests and real access
 * tokens, so everything from the Bearer check to RLS runs for real.
 */
import { createHmac } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";

export const INTEGRATION = process.env.MZ_INTEGRATION === "1";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const secretKey = process.env.SUPABASE_SECRET_KEY!;

const noSession = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

/** Service role: fixtures only (bypasses RLS). */
export function adminClient(): SupabaseClient<Database> {
  return createClient<Database>(url, secretKey, { auth: noSession });
}

/** PostgREST without a session: what anyone on the internet can call. */
export function anonClient(): SupabaseClient<Database> {
  return createClient<Database>(url, publishableKey, { auth: noSession });
}

/** PostgREST as the user: what a malicious client could do with its own token. */
export function userClient(token: string): SupabaseClient<Database> {
  return createClient<Database>(url, publishableKey, {
    auth: noSession,
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

export interface TestUser {
  id: string;
  email: string;
  token: string;
}

const RUN = Date.now().toString(36);

/** A confirmed user, signed in. Emails are unique per run. */
export async function createUser(name: string): Promise<TestUser> {
  const email = `${name}.${RUN}@example.com`;
  const password = `pw-${RUN}-${name}-Aa1!`;
  const { data, error } = await adminClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;

  const anon = createClient<Database>(url, publishableKey, { auth: noSession });
  const { data: session, error: signInError } = await anon.auth.signInWithPassword({
    email,
    password,
  });
  if (signInError) throw signInError;
  return { id: data.user.id, email, token: session.session.access_token };
}

/** A unique business slug for this run. */
export const slug = (name: string) => `${name}-${RUN}`.slice(0, 40);

type Handler = (request: Request, context: { params: Promise<unknown> }) => Promise<Response>;

export interface CallOptions {
  method?: string;
  token?: string;
  tenantId?: string;
  branchId?: string;
  headers?: Record<string, string>;
  body?: unknown;
  params?: Record<string, string>;
}

/** Calls a Route Handler the way Next.js would. */
export async function call(handler: unknown, path: string, options: CallOptions = {}) {
  const headers = new Headers(options.headers);
  if (options.token) headers.set("authorization", `Bearer ${options.token}`);
  if (options.tenantId) headers.set("x-tenant-id", options.tenantId);
  if (options.branchId) headers.set("x-branch-id", options.branchId);
  if (options.body !== undefined) headers.set("content-type", "application/json");

  const request = new Request(`http://localhost:3000${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const response = await (handler as Handler)(request, {
    params: Promise.resolve(options.params ?? {}),
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return {
    status: response.status,
    json: json as Record<string, unknown> & { error?: { code: string } },
    headers: response.headers,
    /** The raw body, for responses that are not JSON (PDF, CSV). */
    text,
  };
}

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) from a base32 secret, as authenticator apps compute it. */
export function totp(secret: string, at = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.replace(/=+$/, "").toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  }
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const hmac = createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}

/**
 * A platform admin (super_admin unless said) who passed MFA, as the admin
 * portal needs: granted with the service role (as `pnpm admin:grant` does),
 * an authenticator enrolled and a code verified. token is the aal2 session.
 */
export async function createVerifiedPlatformAdmin(
  name: string,
  role: "super_admin" | "support_admin" = "super_admin",
): Promise<TestUser> {
  const user = await createUser(name);
  const { error } = await adminClient().rpc("grant_platform_admin", {
    p_email: user.email,
    p_role: role,
  });
  if (error) throw error;
  const browser = createClient<Database>(url, publishableKey, { auth: noSession });
  const password = `pw-${RUN}-${name}-Aa1!`;
  const signedIn = await browser.auth.signInWithPassword({ email: user.email, password });
  if (signedIn.error) throw signedIn.error;
  const enrolled = await browser.auth.mfa.enroll({ factorType: "totp" });
  if (enrolled.error) throw enrolled.error;
  const verified = await browser.auth.mfa.challengeAndVerify({
    factorId: enrolled.data.id,
    code: totp(enrolled.data.totp.secret),
  });
  if (verified.error) throw verified.error;
  return { ...user, token: verified.data.access_token };
}
