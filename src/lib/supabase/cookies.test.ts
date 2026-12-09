import { describe, expect, it } from "vitest";

import { sessionCookieOptions } from "./cookies";

describe("sessionCookieOptions", () => {
  it("marks the session cookies Secure on Vercel", () => {
    expect(sessionCookieOptions("production")).toEqual({ secure: true });
    expect(sessionCookieOptions("preview")).toEqual({ secure: true });
  });

  it("leaves them usable over plain http locally", () => {
    expect(sessionCookieOptions("local")).toEqual({ secure: false });
    expect(sessionCookieOptions("development")).toEqual({ secure: false });
  });
});
