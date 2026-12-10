import { redirect } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { AppError, ERROR_CODES } from "@/lib/errors";
import { logger } from "@/lib/logger";

import { runAction } from "./action";

beforeEach(() => {
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(logger, level).mockImplementation(() => {});
  }
});

describe("runAction", () => {
  it("returns the data on success", async () => {
    await expect(runAction("test.ok", async () => ({ id: 1 }))).resolves.toEqual({
      ok: true,
      data: { id: 1 },
    });
  });

  it("returns validation issues for forms", async () => {
    const result = await runAction("test.validation", async () =>
      z.object({ email: z.email() }).parse({ email: "x" }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        issues: [{ path: "email", message: expect.any(String) }],
      },
    });
  });

  it("returns the message of expected errors", async () => {
    const result = await runAction("test.expected", async () => {
      throw new AppError("UNAUTHENTICATED", { message: "Email or password is incorrect." });
    });
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "UNAUTHENTICATED",
        message: "Email or password is incorrect.",
        requestId: expect.any(String),
      },
    });
  });

  it("hides unexpected errors and logs them at error level (reported to Sentry)", async () => {
    const crash = new Error("database password is hunter2");
    const result = await runAction("test.crash", async () => {
      throw crash;
    });
    expect(result).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: ERROR_CODES.INTERNAL.message,
        requestId: expect.any(String),
      },
    });
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(logger.error).toHaveBeenCalledWith(
      "action failed",
      expect.objectContaining({ error_code: "INTERNAL", err: crash }),
    );
  });

  it("lets redirect() through to Next.js", async () => {
    await expect(runAction("test.redirect", async () => redirect("/next"))).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT"),
    });
  });
});
