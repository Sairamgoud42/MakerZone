import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { FLAG_TYPES } from "@/modules/saas";

import { FLAG_TYPE_LABEL } from "./labels";

describe("admin portal labels", () => {
  it("names every flag type", () => {
    for (const type of FLAG_TYPES) expect(FLAG_TYPE_LABEL[type]).toBeTruthy();
  });

  // From a client file, server pages get a reference: empty labels, and
  // monthLabel() throws on the Revenue page.
  it.each(["labels.ts", "format.ts"])("%s can be read by server pages", (file) => {
    const source = readFileSync(path.join(import.meta.dirname, file), "utf8");
    expect(source).not.toMatch(/^["']use client["']/m);
  });
});
