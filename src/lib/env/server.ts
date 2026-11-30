/**
 * Server-only secrets. Importing this from a Client Component is a build error.
 */
import "server-only";

import { parseEnv, serverEnvSchema } from "./schema";

export const serverEnv = parseEnv(
  serverEnvSchema,
  {
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
    NODE_ENV: process.env.NODE_ENV,
    LOG_LEVEL: process.env.LOG_LEVEL,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
  },
  "server",
);
