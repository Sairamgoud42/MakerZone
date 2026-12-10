import { describe, expect, it } from "vitest";
import { z } from "zod";

import { AppError } from "@/lib/errors";

import { parseJson, parseParams, parseQuery } from "./parse";

const post = (body: string, contentType = "application/json") =>
  new Request("http://localhost/api", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });

async function caught(promise: Promise<unknown> | (() => unknown)): Promise<AppError> {
  try {
    await (typeof promise === "function" ? promise() : promise);
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("expected an AppError");
}

const nameSchema = z.object({ name: z.string().min(1) });

describe("parseJson", () => {
  it("returns typed, validated data", async () => {
    await expect(parseJson(post('{"name":"Asha"}'), nameSchema)).resolves.toEqual({ name: "Asha" });
  });

  it("accepts a content type with a charset", async () => {
    const req = post('{"name":"Asha"}', "application/json; charset=utf-8");
    await expect(parseJson(req, nameSchema)).resolves.toEqual({ name: "Asha" });
  });

  it("rejects invalid fields with VALIDATION_FAILED and issues", async () => {
    const error = await caught(parseJson(post('{"name":""}'), nameSchema));
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.details).toEqual({ issues: [{ path: "name", message: expect.any(String) }] });
  });

  it("rejects broken JSON", async () => {
    const error = await caught(parseJson(post('{"name":'), nameSchema));
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.message).toMatch(/not valid JSON/);
  });

  it("rejects a non-JSON content type", async () => {
    const error = await caught(
      parseJson(post("name=x", "application/x-www-form-urlencoded"), nameSchema),
    );
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.message).toMatch(/Content-Type: application\/json/);
  });

  it("rejects a simple content type that only mentions JSON (no CORS preflight: CSRF)", async () => {
    for (const contentType of ["text/plain; x=application/json", "text/plain;application/json"]) {
      const error = await caught(parseJson(post('{"name":"Asha"}', contentType), nameSchema));
      expect(error.code).toBe("VALIDATION_FAILED");
    }
  });
});

describe("parseQuery", () => {
  const schema = z.object({
    limit: z.coerce.number().int().max(100).default(50),
    tag: z.union([z.string(), z.array(z.string())]).optional(),
  });

  it("coerces values and applies defaults", () => {
    expect(parseQuery(new Request("http://x/api?limit=20"), schema)).toEqual({ limit: 20 });
    expect(parseQuery(new Request("http://x/api"), schema)).toEqual({ limit: 50 });
  });

  it("turns repeated keys into arrays", () => {
    const query = parseQuery(new Request("http://x/api?tag=a&tag=b&tag=c"), schema);
    expect(query.tag).toEqual(["a", "b", "c"]);
  });

  it("rejects invalid values", async () => {
    const error = await caught(() => parseQuery(new Request("http://x/api?limit=500"), schema));
    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.details).toEqual({ issues: [{ path: "limit", message: expect.any(String) }] });
  });
});

describe("parseParams", () => {
  const schema = z.object({ id: z.uuid() });

  it("awaits and validates route params", async () => {
    const id = "6f1c1a52-6b7e-4d61-9a43-2f0c4d1c9b11";
    await expect(parseParams(Promise.resolve({ id }), schema)).resolves.toEqual({ id });
  });

  it("rejects invalid params", async () => {
    const error = await caught(parseParams(Promise.resolve({ id: "nope" }), schema));
    expect(error.code).toBe("VALIDATION_FAILED");
  });
});
