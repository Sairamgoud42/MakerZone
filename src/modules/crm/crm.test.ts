import { describe, expect, it } from "vitest";

import {
  createNoteSchema,
  normalizeTagName,
  renameTagSchema,
  setCustomerTagsSchema,
  sortNotes,
  sortTags,
  timelineQuerySchema,
  updateNoteSchema,
} from ".";

const issues = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((i) => i.message) ?? [];

describe("notes", () => {
  it("takes trimmed text and an optional pin", () => {
    expect(createNoteSchema.parse({ body: "  Allergic to nuts  " })).toEqual({
      body: "Allergic to nuts",
      isPinned: false,
    });
    expect(createNoteSchema.parse({ body: "VIP", isPinned: true }).isPinned).toBe(true);
    expect(issues(createNoteSchema.safeParse({ body: "   " }))).toEqual(["Write the note."]);
    expect(issues(createNoteSchema.safeParse({ body: "x".repeat(2001) }))).toEqual([
      "Keep the note under 2000 characters.",
    ]);
    expect(createNoteSchema.safeParse({ body: "x", author: "me" }).success).toBe(false);
  });

  it("changes the text, the pin or both, but something", () => {
    expect(updateNoteSchema.parse({ isPinned: false })).toEqual({ isPinned: false });
    expect(updateNoteSchema.parse({ body: " New " })).toEqual({ body: "New" });
    expect(issues(updateNoteSchema.safeParse({}))).toEqual(["Change the text or the pin."]);
  });

  it("puts pinned notes first, then the newest", () => {
    const note = (id: string, isPinned: boolean, createdAt: string) => ({
      id,
      isPinned,
      createdAt,
    });
    expect(
      sortNotes([
        note("old", false, "2026-12-01T10:00:00Z"),
        note("pinned-old", true, "2026-11-01T10:00:00Z"),
        note("new", false, "2026-12-08T10:00:00+05:30"),
        note("pinned-new", true, "2026-12-02T10:00:00Z"),
      ]).map((n) => n.id),
    ).toEqual(["pinned-new", "pinned-old", "new", "old"]);
  });
});

describe("tags", () => {
  it("keeps names as the database does: trimmed, spaces collapsed", () => {
    expect(normalizeTagName("  Prefers   mornings ")).toBe("Prefers mornings");
  });

  it("lists a customer's tags once each, whatever the case", () => {
    expect(setCustomerTagsSchema.parse({ tags: ["VIP", " vip", "Regular "] })).toEqual({
      tags: ["VIP", "Regular"],
    });
    expect(setCustomerTagsSchema.parse({ tags: [] })).toEqual({ tags: [] });
  });

  it("refuses empty, long, comma'd and too many tags", () => {
    expect(issues(setCustomerTagsSchema.safeParse({ tags: [" "] }))).toEqual(["Name the tag."]);
    expect(issues(setCustomerTagsSchema.safeParse({ tags: ["x".repeat(41)] }))).toEqual([
      "Keep tags under 40 characters.",
    ]);
    expect(issues(setCustomerTagsSchema.safeParse({ tags: ["a, b"] }))).toEqual([
      "Leave commas out of tags.",
    ]);
    expect(
      issues(
        setCustomerTagsSchema.safeParse({ tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }),
      ),
    ).toEqual(["At most 20 tags per customer."]);
    expect(renameTagSchema.parse({ name: " Gold  member " })).toEqual({ name: "Gold member" });
  });

  it("sorts by name, whatever the case", () => {
    expect(sortTags([{ name: "vip" }, { name: "Allergy" }, { name: "Regular" }])).toEqual([
      { name: "Allergy" },
      { name: "Regular" },
      { name: "vip" },
    ]);
  });
});

describe("timeline query", () => {
  it("pages from where the last page ended, both parts or neither", () => {
    expect(timelineQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(
      timelineQuerySchema.parse({
        before: "2026-12-08T04:30:00.123456+00:00",
        beforeId: "6f1c1a52-4d3e-4c55-9d38-2b8f3a1c0e11",
        limit: "5",
      }),
    ).toEqual({
      before: "2026-12-08T04:30:00.123456+00:00",
      beforeId: "6f1c1a52-4d3e-4c55-9d38-2b8f3a1c0e11",
      limit: 5,
    });
    expect(issues(timelineQuerySchema.safeParse({ before: "2026-12-08T04:30:00Z" }))).toEqual([
      "Give both before and beforeId, as the last page gave them.",
    ]);
    expect(timelineQuerySchema.safeParse({ limit: "51" }).success).toBe(false);
  });
});
