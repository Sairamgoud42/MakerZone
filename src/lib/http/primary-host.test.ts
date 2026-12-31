import { describe, expect, it } from "vitest";

import { primaryHostRedirect, type PrimaryHostRequest } from "./primary-host";

const visit = (overrides: Partial<PrimaryHostRequest> = {}): PrimaryHostRequest => ({
  method: "GET",
  protocol: "https:",
  hostname: "glow.makerzone.app",
  port: "",
  pathname: "/book",
  search: "?service=cut",
  ...overrides,
});

describe("primaryHostRedirect", () => {
  it("sends page visits on another address to the main one, keeping the path and query", () => {
    expect(primaryHostRedirect(visit(), "book.glow.in")).toBe(
      "https://book.glow.in/book?service=cut",
    );
    expect(
      primaryHostRedirect(visit({ method: "HEAD", pathname: "/", search: "" }), "book.glow.in"),
    ).toBe("https://book.glow.in/");
  });

  it("keeps the protocol and port (local development)", () => {
    expect(
      primaryHostRedirect(
        visit({ protocol: "http:", hostname: "glow.localhost", port: "3000", search: "" }),
        "book.glow.test",
      ),
    ).toBe("http://book.glow.test:3000/book");
  });

  it("serves the request where it is without a main domain, or on it", () => {
    expect(primaryHostRedirect(visit(), null)).toBeNull();
    expect(primaryHostRedirect(visit({ hostname: "book.glow.in" }), "book.glow.in")).toBeNull();
  });

  it("never redirects API calls or anything but GET and HEAD", () => {
    expect(
      primaryHostRedirect(visit({ pathname: "/api/v1/public/slots" }), "book.glow.in"),
    ).toBeNull();
    expect(primaryHostRedirect(visit({ pathname: "/api" }), "book.glow.in")).toBeNull();
    expect(primaryHostRedirect(visit({ method: "POST" }), "book.glow.in")).toBeNull();
    expect(primaryHostRedirect(visit({ method: "OPTIONS" }), "book.glow.in")).toBeNull();
    // A page that merely starts with "api" is still a page.
    expect(primaryHostRedirect(visit({ pathname: "/apiary" }), "book.glow.in")).toBe(
      "https://book.glow.in/apiary?service=cut",
    );
  });
});
