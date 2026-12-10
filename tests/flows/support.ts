import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, type APIResponse } from "@playwright/test";

/** The local stack's mail catcher (supabase/config.jsonc → local_smtp). */
const MAILPIT_URL = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";

/** What the journey leaves in the database, for the check after the restore drill. */
export interface JourneyState {
  email: string;
  password: string;
  branchId: string;
  serviceId: string;
  customerId: string;
  /** The billed appointment's start (an instant). */
  firstStartAt: string;
  invoiceNumber: string;
  paid: number;
}

const STATE_FILE = resolve(process.env.FLOWS_STATE_FILE ?? ".flows-state.json");

export function saveJourney(state: JourneyState): void {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

export function loadJourney(): JourneyState {
  if (!existsSync(STATE_FILE)) {
    throw new Error(`${STATE_FILE} is missing: run the journey (business-day.spec.ts) first.`);
  }
  return JSON.parse(readFileSync(STATE_FILE, "utf8")) as JourneyState;
}

interface MailpitSearch {
  messages: { ID: string }[];
}
interface MailpitMessage {
  HTML: string;
  Text: string;
}

/**
 * The link in the newest email to `to`, polled until it arrives. Supabase's
 * confirmation email has one link: its verify endpoint, which starts the
 * session and redirects to our /auth/confirm.
 */
export async function emailLink(to: string, timeoutMs = 30_000): Promise<string> {
  const query = encodeURIComponent(`to:"${to}"`);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const search = await fetch(`${MAILPIT_URL}/api/v1/search?query=${query}`);
    if (search.ok) {
      const found = (await search.json()) as MailpitSearch;
      const id = found.messages[0]?.ID;
      if (id) {
        const message = (await (
          await fetch(`${MAILPIT_URL}/api/v1/message/${id}`)
        ).json()) as MailpitMessage;
        const href =
          /href="([^"]+)"/.exec(message.HTML)?.[1] ?? /https?:\/\/\S+/.exec(message.Text)?.[0];
        if (!href) throw new Error(`The email to ${to} has no link.`);
        return href.replaceAll("&amp;", "&");
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No email to ${to} within ${timeoutMs / 1000}s (Mailpit at ${MAILPIT_URL}).`);
}

/** Wall-clock date, hour and minute in a time zone. */
export function wallClock(now: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

/*
 * A booking can't start in the past, and billing waits for the appointment's
 * day, so the journey books later today. These zones, between them, have
 * daytime (08:00–17:00) at every hour of the UTC day, in summer and winter,
 * so the test runs the same whenever CI does.
 */
const ZONES = [
  "Asia/Kolkata",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
  "Asia/Tokyo",
];

/** A zone where it is now daytime, and a start time later today there (on the hour). */
export function daytimeSlot(now = new Date()) {
  for (const zone of ZONES) {
    const clock = wallClock(now, zone);
    if (clock.hour >= 8 && clock.hour < 17) {
      // At least an hour ahead, on the hour, so it fits any slot interval.
      const hour = clock.hour + 2;
      return { zone, date: clock.date, time: `${String(hour).padStart(2, "0")}:00` };
    }
  }
  throw new Error(`No zone has daytime at ${now.toISOString()}; add one to ZONES.`);
}

/** Fails with the response body, so an API refusal says why. */
export async function expectOk(response: APIResponse): Promise<APIResponse> {
  expect(response.ok(), `${response.status()} ${response.url()}: ${await response.text()}`).toBe(
    true,
  );
  return response;
}
