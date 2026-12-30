/** The help centre's Markdown (Task 12.3). */
import { describe, expect, it } from "vitest";

import { markdownText, parseInline, parseMarkdown, safeHref } from "./markdown";

describe("parseInline", () => {
  it("reads bold, italic, code and links", () => {
    expect(parseInline("Open **Settings → Users**, then *Invite* `now`.")).toEqual([
      { type: "text", value: "Open " },
      { type: "strong", children: [{ type: "text", value: "Settings → Users" }] },
      { type: "text", value: ", then " },
      { type: "em", children: [{ type: "text", value: "Invite" }] },
      { type: "text", value: " " },
      { type: "code", value: "now" },
      { type: "text", value: "." },
    ]);
    expect(parseInline("[the **plan**](/settings/subscription)")).toEqual([
      {
        type: "link",
        href: "/settings/subscription",
        children: [
          { type: "text", value: "the " },
          { type: "strong", children: [{ type: "text", value: "plan" }] },
        ],
      },
    ]);
  });

  it("keeps words with underscores, lone stars and escapes as they are", () => {
    expect(parseInline("settings_users and 2 * 3 * 4")).toEqual([
      { type: "text", value: "settings_users and 2 * 3 * 4" },
    ]);
    expect(parseInline("\\*not italic\\* and **open")).toEqual([
      { type: "text", value: "*not italic* and **open" },
    ]);
    expect(parseInline("_yes_ please")).toEqual([
      { type: "em", children: [{ type: "text", value: "yes" }] },
      { type: "text", value: " please" },
    ]);
  });

  it("drops links that could run script or leave by a trick, keeping their text", () => {
    expect(parseInline("[click](javascript:alert(1))")).toEqual([
      { type: "text", value: "click" },
      { type: "text", value: ")" },
    ]);
    expect(parseInline("[x](//evil.example)")).toEqual([{ type: "text", value: "x" }]);
    expect(parseInline("[x](data:text/html,hi)")).toEqual([{ type: "text", value: "x" }]);
    expect(safeHref("https://makerzone.example/a")).toBe("https://makerzone.example/a");
    expect(safeHref("mailto:help@example.com")).toBe("mailto:help@example.com");
    expect(safeHref("#steps")).toBe("#steps");
    expect(safeHref(" JavaScript:alert(1)")).toBeNull();
  });

  it("never reads HTML", () => {
    expect(parseInline("<img src=x onerror=alert(1)>")).toEqual([
      { type: "text", value: "<img src=x onerror=alert(1)>" },
    ]);
  });
});

describe("parseMarkdown", () => {
  it("reads headings, paragraphs, lists, quotes, code and rules", () => {
    const blocks = parseMarkdown(
      [
        "# Title",
        "",
        "A paragraph",
        "on two lines.",
        "## Steps",
        "1. One",
        "2. Two",
        "   still two",
        "",
        "3. Three",
        "",
        "- a",
        "* b",
        "",
        "> Tip: one",
        ">",
        "> two",
        "",
        "```",
        "**not bold**",
        "```",
        "---",
        "#### Small",
      ].join("\n"),
    );
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "heading",
      "list",
      "list",
      "quote",
      "code",
      "rule",
      "heading",
    ]);
    expect(blocks[0]).toEqual({
      type: "heading",
      level: 2,
      children: [{ type: "text", value: "Title" }],
    });
    expect(blocks[1]).toEqual({
      type: "paragraph",
      children: [{ type: "text", value: "A paragraph on two lines." }],
    });
    expect(blocks[3]).toMatchObject({ ordered: true, start: 1 });
    expect(blocks[3]?.type === "list" && blocks[3].items).toEqual([
      [{ type: "text", value: "One" }],
      [{ type: "text", value: "Two still two" }],
      [{ type: "text", value: "Three" }],
    ]);
    expect(blocks[4]).toMatchObject({ ordered: false });
    expect(blocks[5]).toEqual({
      type: "quote",
      paragraphs: [[{ type: "text", value: "Tip: one" }], [{ type: "text", value: "two" }]],
    });
    expect(blocks[6]).toEqual({ type: "code", value: "**not bold**" });
    expect(blocks[8]).toMatchObject({ level: 4 });
  });

  it("starts a numbered list where it says", () => {
    expect(parseMarkdown("3) Three\n4) Four")[0]).toMatchObject({ ordered: true, start: 3 });
  });

  it("reads Windows line ends and empty text", () => {
    expect(parseMarkdown("a\r\nb")).toEqual([
      { type: "paragraph", children: [{ type: "text", value: "a b" }] },
    ]);
    expect(parseMarkdown("")).toEqual([]);
  });
});

describe("markdownText", () => {
  it("is the text without the marks", () => {
    expect(markdownText("## Hi\n\nOpen **Settings**.\n\n- [one](/a)\n- two")).toBe(
      "Hi Open Settings. one two",
    );
  });
});
