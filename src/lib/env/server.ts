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
    CRON_SECRET: process.env.CRON_SECRET,
    TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY,
    RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
    RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
    MSG91_AUTH_KEY: process.env.MSG91_AUTH_KEY,
    WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID,
    RESEND_WEBHOOK_SECRET: process.env.RESEND_WEBHOOK_SECRET,
    MSG91_WEBHOOK_TOKEN: process.env.MSG91_WEBHOOK_TOKEN,
    WHATSAPP_APP_SECRET: process.env.WHATSAPP_APP_SECRET,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    DOMAINS_VERCEL_TOKEN: process.env.DOMAINS_VERCEL_TOKEN,
    DOMAINS_VERCEL_PROJECT_ID: process.env.DOMAINS_VERCEL_PROJECT_ID,
    DOMAINS_VERCEL_TEAM_ID: process.env.DOMAINS_VERCEL_TEAM_ID,
    SUPABASE_AUTH_EMAIL_HOOK_SECRET: process.env.SUPABASE_AUTH_EMAIL_HOOK_SECRET,
    VERCEL_URL: process.env.VERCEL_URL,
    VERCEL_BRANCH_URL: process.env.VERCEL_BRANCH_URL,
    VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
  },
  "server",
);
