/**
 * Browser-safe environment, usable in Server and Client Components.
 *
 * Each variable is referenced as a literal `process.env.NEXT_PUBLIC_*` so
 * Next.js can inline it at build time (dynamic lookups are not inlined).
 */
import { parseEnv, publicEnvSchema } from "./schema";

export const publicEnv = parseEnv(
  publicEnvSchema,
  {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  },
  "public",
);
