/**
 * Server-only secrets. Importing this from a Client Component is a build error.
 */
import "server-only";

import { parseEnv, serverEnvSchema } from "./schema";

export const serverEnv = parseEnv(
  serverEnvSchema,
  {
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
  },
  "server",
);
