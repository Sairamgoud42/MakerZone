/**
 * Makes an existing user a platform admin (Task 4.1 bootstrap; the platform
 * users screen comes in Task 4.9).
 *
 *   pnpm admin:grant you@example.com               Super Admin
 *   pnpm admin:grant support@example.com support_admin
 *
 * The user must have signed up first. Uses SUPABASE_SECRET_KEY and
 * NEXT_PUBLIC_SUPABASE_URL from .env.local, so it acts on the project those
 * point at (the dev project). Platform admins always need MFA: they set up an
 * authenticator the first time they open the admin portal.
 */
import { createClient } from "@supabase/supabase-js";

const [email, role = "super_admin"] = process.argv.slice(2);
if (!email || !["super_admin", "support_admin"].includes(role)) {
  console.error("Usage: pnpm admin:grant <email> [super_admin|support_admin]");
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
if (!url || !secret) {
  console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set (.env.local).");
  process.exit(1);
}

const client = createClient(url, secret, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const { data, error } = await client.rpc("grant_platform_admin", { p_email: email, p_role: role });
if (error) {
  console.error(`Could not grant ${role}: ${error.message}`);
  process.exit(1);
}
console.log(`${email} (${data}) is now ${role} on ${new URL(url).host}.`);
console.log(
  "Open the admin portal (http://admin.localhost:3000 locally) and set up an authenticator.",
);
