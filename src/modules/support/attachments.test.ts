/** What a support ticket takes as a file (Task 12.2). */
import { describe, expect, it } from "vitest";

import {
  ATTACHMENT_MAX_BYTES,
  addAttachmentSchema,
  adminAddAttachmentSchema,
  attachmentContentQuerySchema,
  attachmentPathPattern,
  attachmentProblem,
  attachmentUploadUrlSchema,
} from "./attachments";

const T = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a01";
const K = "0b7f7a52-3a0e-4c55-9d5b-0d6f2f1f0a02";
const U = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";

describe("attachmentProblem", () => {
  it("takes a PDF or an image up to 10 MB", () => {
    expect(attachmentProblem({ type: "image/png", size: 2048 })).toBeNull();
    expect(attachmentProblem({ type: "application/pdf", size: ATTACHMENT_MAX_BYTES })).toBeNull();
    expect(attachmentProblem({ type: "application/zip", size: 10 })).toBe(
      "Use a PDF, PNG, JPEG or WebP file.",
    );
    expect(attachmentProblem({ type: "image/webp", size: 0 })).toBe("The file is empty.");
    expect(attachmentProblem({ type: "image/jpeg", size: ATTACHMENT_MAX_BYTES + 1 })).toBe(
      "The file must be at most 10 MB.",
    );
  });
});

describe("attachmentPathPattern", () => {
  it("matches only the ticket's folder of the business, with an allowed extension", () => {
    const pattern = attachmentPathPattern(T, K);
    expect(pattern.test(`${T}/support/${K}/${U}.png`)).toBe(true);
    expect(pattern.test(`${T}/support/${K}/${U}.jpg`)).toBe(true);
    expect(pattern.test(`${T}/support/${U}/${U}.png`)).toBe(false);
    expect(pattern.test(`${U}/support/${K}/${U}.png`)).toBe(false);
    expect(pattern.test(`${T}/support/${K}/${U}.svg`)).toBe(false);
    expect(pattern.test(`${T}/support/${K}/../${U}.png`)).toBe(false);
    expect(pattern.test(`${T}/core/customers/${K}/${U}.pdf`)).toBe(false);
  });
});

describe("schemas", () => {
  it("asks for an upload URL with the type and size", () => {
    expect(attachmentUploadUrlSchema.parse({ mime: "image/png", size: 10 })).toEqual({
      mime: "image/png",
      size: 10,
    });
    const issues = (value: unknown) =>
      attachmentUploadUrlSchema
        .safeParse(value)
        .error?.issues.map((i) => `${i.path}: ${i.message}`);
    expect(issues({ mime: "text/html", size: 0 })).toEqual([
      "mime: Use a PDF, PNG, JPEG or WebP file.",
      "size: The file is empty.",
    ]);
    expect(issues({ mime: "image/png", size: 1.5 })).toEqual([
      "size: Give the file's size in bytes.",
    ]);
    expect(issues({ mime: "image/png", size: 10, path: "x" })).toHaveLength(1);
  });

  it("adds an upload by its path; only support marks one internal", () => {
    expect(addAttachmentSchema.parse({ path: "p", name: "shot.png" })).toEqual({
      path: "p",
      name: "shot.png",
    });
    expect(addAttachmentSchema.safeParse({ path: "p", internal: true }).success).toBe(false);
    expect(adminAddAttachmentSchema.parse({ path: "p" })).toEqual({ path: "p", internal: false });
    expect(adminAddAttachmentSchema.parse({ path: "p", internal: true }).internal).toBe(true);
  });

  it("downloads with ?download=1", () => {
    expect(attachmentContentQuerySchema.parse({ download: "1" })).toEqual({ download: true });
    expect(attachmentContentQuerySchema.parse({})).toEqual({});
  });
});
