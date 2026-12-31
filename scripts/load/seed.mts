/**
 * Seeds a made-up business for the k6 load test (tests/load/api.js) and writes
 * what the test needs to tests/load/.fixture.json (git-ignored).
 *
 *   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/load/seed.mts
 *
 * The app must be running at LOAD_BASE_URL (default http://localhost:3000)
 * against the Supabase in NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SECRET_KEY.
 * Both must be on this machine: it refuses anything else, so it can't fill
 * the dev or production project with test data by mistake.
 *
 * Through the API, as the owner: 4 staff working 09:00–20:00 every day,
 * 6 services each of them performs, online booking on, LOAD_CUSTOMERS
 * customers (default 200) and an appointment an hour for each staff member
 * over the next 7 days.
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
const TIME_ZONE = "Asia/Kolkata";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secret = process.env.SUPABASE_SECRET_KEY;
const base = (process.env.LOAD_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const customerCount = Number(process.env.LOAD_CUSTOMERS ?? 200);

function fail(message: string): never {
  console.error(`seed: ${message}`);
  process.exit(1);
}

if (!url || !publishable || !secret)
  fail(
    "NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY must be set.",
  );
for (const [name, value] of [
  ["NEXT_PUBLIC_SUPABASE_URL", url],
  ["LOAD_BASE_URL", base],
] as const) {
  const host = new URL(value).hostname;
  if (!LOCAL.has(host)) fail(`${name} is ${host}; load-test data goes to a local stack only.`);
}
if (!Number.isInteger(customerCount) || customerCount < 1 || customerCount > 5000)
  fail("LOAD_CUSTOMERS must be a whole number from 1 to 5000.");

const run = Date.now().toString(36);
const noSession = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

// The owner: a confirmed user, signed in.
const email = `load-owner.${run}@example.com`;
const password = `Load-${randomUUID()}`;
const admin = createClient(url, secret, { auth: noSession });
const user = await admin.auth.admin.createUser({ email, password, email_confirm: true });
if (user.error) fail(`creating the owner: ${user.error.message}`);
const signIn = await createClient(url, publishable, { auth: noSession }).auth.signInWithPassword({
  email,
  password,
});
if (signIn.error) fail(`signing in: ${signIn.error.message}`);
const token = signIn.data.session.access_token;

const slug = `load-${run}`;
const provisioned = await createClient(url, publishable, {
  auth: noSession,
  global: { headers: { Authorization: `Bearer ${token}` } },
}).rpc("provision_tenant", {
  p_slug: slug,
  p_legal_name: "Load Test Salon",
  p_display_name: "Load Test Salon",
  p_business_type: "salon",
  p_plan_key: "professional",
  p_timezone: TIME_ZONE,
});
if (provisioned.error) fail(`provisioning: ${provisioned.error.message}`);
const tenantId = provisioned.data as string;
const branch = await admin
  .from("tenant_branches")
  .select("id")
  .eq("tenant_id", tenantId)
  .eq("is_default", true)
  .single();
if (branch.error) fail(`reading the branch: ${branch.error.message}`);
const branchId = (branch.data as { id: string }).id;

interface Answer {
  status: number;
  json: Record<string, unknown> | null;
  text: string;
}

async function api(method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "x-tenant-id": tenantId,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    // Not JSON: kept as text for the error message.
  }
  return { status: response.status, json, text };
}

async function expectStatus(answer: Promise<Answer>, status: number, what: string) {
  const got = await answer;
  if (got.status !== status) fail(`${what}: ${got.status} ${got.text.slice(0, 300)}`);
  return got;
}

const created = async (path: string, body: unknown, what: string) =>
  (await expectStatus(api("POST", path, body), 201, what)).json!.id as string;

/** Runs the jobs `width` at a time. */
async function inBatches<T>(jobs: (() => Promise<T>)[], width: number): Promise<T[]> {
  const results: T[] = [];
  for (let i = 0; i < jobs.length; i += width)
    results.push(...(await Promise.all(jobs.slice(i, i + width).map((job) => job()))));
  return results;
}

const SERVICES = [
  { name: "Haircut", durationMin: "30", price: "400" },
  { name: "Hair colour", durationMin: "60", price: "1800" },
  { name: "Facial", durationMin: "45", price: "1200" },
  { name: "Manicure", durationMin: "30", price: "500" },
  { name: "Pedicure", durationMin: "45", price: "600" },
  { name: "Head massage", durationMin: "30", price: "350" },
];
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

const staffIds = await Promise.all(
  [1, 2, 3, 4].map((n) =>
    created("/api/v1/staff", { displayName: `Stylist ${n}`, branchIds: [branchId] }, "staff"),
  ),
);
const serviceIds = await Promise.all(
  SERVICES.map((service) => created("/api/v1/services", service, `service ${service.name}`)),
);
await Promise.all([
  ...serviceIds.map((id) =>
    expectStatus(
      api("PUT", `/api/v1/services/${id}/staff`, {
        staff: staffIds.map((staffId) => ({ staffId })),
      }),
      204,
      "service staff",
    ),
  ),
  ...staffIds.map((id) =>
    expectStatus(
      api("PUT", `/api/v1/staff/${id}/schedules`, {
        hours: WEEKDAYS.map((weekday) => ({ weekday, branchId, start: "09:00", end: "20:00" })),
        breaks: [],
      }),
      204,
      "schedule",
    ),
  ),
]);
await expectStatus(
  api("PUT", "/api/v1/booking-policies/business", { onlineBooking: true }),
  200,
  "online booking",
);

const customerIds = await inBatches(
  Array.from(
    { length: customerCount },
    (_, i) => () => created("/api/v1/customers", { fullName: `Customer ${i + 1}` }, "customer"),
  ),
  10,
);

/** The next 7 days at the branch, from tomorrow (YYYY-MM-DD). */
const days = Array.from({ length: 7 }, (_, i) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(
    new Date(Date.now() + (i + 1) * 86_400_000),
  ),
);

// One appointment an hour, 09:00–18:00, for each staff member (no overlaps:
// no service is longer than an hour).
const bookings = days.flatMap((day, d) =>
  staffIds.flatMap((staffId, s) =>
    Array.from({ length: 10 }, (_, h) => {
      const n = (d * staffIds.length + s) * 10 + h;
      return () =>
        api("POST", "/api/v1/appointments", {
          branchId,
          customerId: customerIds[n % customerIds.length],
          startAt: `${day}T${String(9 + h).padStart(2, "0")}:00:00+05:30`,
          services: [{ serviceId: serviceIds[n % serviceIds.length], staffId }],
          idempotencyKey: `load-${run}-${n}`,
        });
    }),
  ),
);
const booked = await inBatches(bookings, 8);
const refused = booked.filter((b) => b.status !== 201);
if (refused.length > bookings.length / 10)
  fail(
    `${refused.length} of ${bookings.length} appointments refused, e.g. ${refused[0].status} ${refused[0].text.slice(0, 300)}`,
  );

const port = new URL(base).port;
const fixture = {
  baseUrl: base,
  // The business's own site: the platform domain is localhost here.
  siteHost: `${slug}.localhost${port ? `:${port}` : ""}`,
  token,
  tenantId,
  branchId,
  staffIds,
  serviceIds,
  customerIds,
  days,
  timeZone: TIME_ZONE,
};
writeFileSync(
  new URL("../../tests/load/.fixture.json", import.meta.url),
  JSON.stringify(fixture, null, 2),
);
console.log(
  `seed: ${slug} with ${staffIds.length} staff, ${serviceIds.length} services, ` +
    `${customerIds.length} customers and ${booked.length - refused.length} appointments.`,
);
