import { createHash, timingSafeEqual } from "node:crypto";

export type Body = Record<string, unknown>;

export const isObject = (value: unknown): value is Body =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const text = (value: unknown): string | null => {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
};

export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Unix seconds ("1700000000" or 1700000000) → a Date; null when it isn't one. */
export function fromUnixSeconds(value: unknown): Date | null {
  const raw = text(value);
  if (!raw || !/^[0-9]{9,11}$/.test(raw)) return null;
  return new Date(Number(raw) * 1000);
}

/** Compares two secrets in constant time (whatever their lengths). */
export function sameSecret(given: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(expected)) && given.length === expected.length;
}

/** Shortens provider text kept as a reason. */
export const clip = (value: string, max = 500): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;
