/**
 * server.ts and public.ts pass each variable to the schema by name (Next.js
 * inlines only literal process.env.X). A variable the schema knows but they
 * leave out is silently always unset, so every schema key must be passed.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { publicEnvSchema, serverEnvSchema } from "./schema";

const passed = (file: string) =>
  [
    ...readFileSync(join(__dirname, file), "utf8").matchAll(
      /^\s+([A-Z][A-Z0-9_]+): process\.env\.\1,$/gm,
    ),
  ]
    .map((m) => m[1])
    .sort();

describe("environment mapping", () => {
  it("passes every server variable the schema knows", () => {
    expect(passed("server.ts")).toEqual(Object.keys(serverEnvSchema.shape).sort());
  });

  it("passes every public variable the schema knows", () => {
    expect(passed("public.ts")).toEqual(Object.keys(publicEnvSchema.shape).sort());
  });
});
