import { describe, expect, it } from "vitest";

import { generateToken, hashToken } from "./tokens";

describe("tokens", () => {
  it("generates 43-character URL-safe tokens, different every time", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it("hashes with SHA-256 (lowercase hex)", () => {
    expect(hashToken("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
