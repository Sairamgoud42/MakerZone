// k6 load test (requirements §30 "Performance", Phase 12B): the four paths
// NFR-03 sets targets for, at once, as a busy day would mix them.
//
//   slot search   the desk's free times for a service      p95 < 500 ms
//   portal        the business's site: offer, free times    p95 < 400 / 500 ms
//   calendar      the week's appointments for the branch    p95 < 400 ms
//   billing       a walk-in invoice, then its cash payment  p95 < 400 ms each
//
// Fewer than 1% of requests may fail. The data comes from
// scripts/load/seed.mts (tests/load/.fixture.json); see the README, "Load
// tests". Options, all through --env:
//   LOAD_DURATION  how long each scenario runs (default 2m)
//   LOAD_SCALE     multiplies every rate (default 1: 22 requests a second)
import { check, fail } from "k6";
import http from "k6/http";

const fixture = JSON.parse(open("./.fixture.json"));

const DURATION = __ENV.LOAD_DURATION || "2m";
const SCALE = Number(__ENV.LOAD_SCALE || "1");
if (!(SCALE > 0)) fail("LOAD_SCALE must be a number above 0.");

/** A steady arrival rate (iterations a second), whatever the response times. */
function steady(exec, perSecond) {
  const rate = Math.max(1, Math.round(perSecond * SCALE));
  return {
    executor: "constant-arrival-rate",
    exec,
    rate,
    timeUnit: "1s",
    duration: DURATION,
    preAllocatedVUs: rate * 2,
    maxVUs: rate * 10,
  };
}

export const options = {
  scenarios: {
    slot_search: steady("slotSearch", 6),
    portal: steady("portal", 4),
    calendar: steady("calendar", 4),
    billing: steady("billing", 2),
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
    "http_req_duration{name:availability}": ["p(95)<500"],
    "http_req_duration{name:portal offer}": ["p(95)<400"],
    "http_req_duration{name:portal slots}": ["p(95)<500"],
    "http_req_duration{name:calendar week}": ["p(95)<400"],
    "http_req_duration{name:create invoice}": ["p(95)<400"],
    "http_req_duration{name:record payment}": ["p(95)<400"],
  },
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** The desk's requests: the owner's token, the business in the header. */
function desk(name, extra = {}) {
  return {
    tags: { name },
    headers: {
      authorization: `Bearer ${fixture.token}`,
      "x-tenant-id": fixture.tenantId,
      ...extra,
    },
  };
}

/**
 * The business's own site, as a customer's browser asks it. Each iteration
 * is another customer (another address), as the portal's limits count them.
 */
function site(name) {
  const octet = () => 1 + Math.floor(Math.random() * 254);
  return {
    tags: { name },
    headers: {
      Host: fixture.siteHost,
      "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}`,
    },
  };
}

const query = (params) =>
  Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");

const ok = (response, what) =>
  check(response, { [`${what}: ${response.request.method} 2xx`]: (r) => r.status < 300 });

export function slotSearch() {
  const params = query({
    branchId: fixture.branchId,
    serviceId: pick(fixture.serviceIds),
    date: pick(fixture.days),
  });
  ok(
    http.get(`${fixture.baseUrl}/api/v1/availability?${params}`, desk("availability")),
    "availability",
  );
}

export function portal() {
  ok(http.get(`${fixture.baseUrl}/api/public/booking`, site("portal offer")), "portal offer");
  const params = query({
    branchId: fixture.branchId,
    serviceId: pick(fixture.serviceIds),
    date: pick(fixture.days),
  });
  ok(
    http.get(`${fixture.baseUrl}/api/public/booking/slots?${params}`, site("portal slots")),
    "portal slots",
  );
}

export function calendar() {
  // A week from one of the seeded days, as the calendar's week view asks.
  const start = pick(fixture.days);
  const end = new Date(`${start}T00:00:00+05:30`);
  end.setUTCDate(end.getUTCDate() + 7);
  const params = query({
    branchId: fixture.branchId,
    from: `${start}T00:00:00+05:30`,
    to: end.toISOString(),
  });
  ok(
    http.get(`${fixture.baseUrl}/api/v1/appointments?${params}`, desk("calendar week")),
    "calendar week",
  );
}

export function billing() {
  const json = { "content-type": "application/json" };
  const invoice = http.post(
    `${fixture.baseUrl}/api/v1/invoices`,
    JSON.stringify({
      branchId: fixture.branchId,
      billTo: { name: "Walk-in" },
      lines: [{ serviceId: pick(fixture.serviceIds), qty: "1" }],
      idempotencyKey: `load-${__VU}-${__ITER}-${Date.now()}`,
    }),
    desk("create invoice", json),
  );
  if (!ok(invoice, "create invoice")) return;
  const { id, grandTotal } = invoice.json();
  ok(
    http.post(
      `${fixture.baseUrl}/api/v1/invoices/${id}/payments`,
      JSON.stringify({ payments: [{ method: "cash", amount: grandTotal }] }),
      desk("record payment", json),
    ),
    "record payment",
  );
}
