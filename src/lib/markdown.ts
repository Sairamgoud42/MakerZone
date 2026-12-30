/**
 * A small, safe Markdown parser for help centre articles (Task 12.3).
 *
 * Blocks: headings (# to ####), paragraphs, bulleted (- * +) and numbered
 * (1. or 1)) lists, quotes (>), fenced code (```), rules (---).
 * Inline: **bold**, *italic* or _italic_, `code`, [links](url), and \ to
 * take a character literally.
 *
 * It returns a tree that is rendered as React elements: no HTML is ever
 * passed through, and links go only to http(s), mailto, the same site (/…)
 * or a heading on the page (#…).
 */

export type MarkdownInline =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "strong"; children: MarkdownInline[] }
  | { type: "em"; children: MarkdownInline[] }
  | { type: "link"; href: string; children: MarkdownInline[] };

export type MarkdownBlock =
  | { type: "heading"; level: 2 | 3 | 4; children: MarkdownInline[] }
  | { type: "paragraph"; children: MarkdownInline[] }
  | { type: "list"; ordered: boolean; start: number; items: MarkdownInline[][] }
  | { type: "quote"; paragraphs: MarkdownInline[][] }
  | { type: "code"; value: string }
  | { type: "rule" };

const ESCAPABLE = "\\`*_[]()#+-.!>";
const WORD = /[\p{L}\p{N}]/u;

/** A link target we allow, or null. */
export function safeHref(href: string): string | null {
  const url = href.trim();
  if (/^(https?:\/\/|mailto:)/i.test(url)) return url;
  if (/^\/(?!\/)/.test(url) || url.startsWith("#")) return url;
  return null;
}

/** The index of the `]` closing the `[` at `open`, or -1. */
function closingBracket(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "\\") {
      i++;
      continue;
    }
    if (src[i] === "[") depth++;
    if (src[i] === "]" && --depth === 0) return i;
  }
  return -1;
}

/** Where a single * or _ emphasis opened at `open` closes, or -1. */
function closingEmphasis(src: string, open: number, mark: string): number {
  for (let i = open + 2; i < src.length; i++) {
    if (src[i] === "\\") {
      i++;
      continue;
    }
    if (src[i] !== mark || src[i - 1] === " ") continue;
    if (mark === "*" && src[i + 1] === "*") {
      i++;
      continue;
    }
    if (mark === "_" && i + 1 < src.length && WORD.test(src[i + 1] ?? "")) continue;
    return i;
  }
  return -1;
}

export function parseInline(src: string): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ type: "text", value: text });
    text = "";
  };

  let i = 0;
  while (i < src.length) {
    const ch = src[i] as string;

    if (ch === "\\" && i + 1 < src.length && ESCAPABLE.includes(src[i + 1] as string)) {
      text += src[i + 1];
      i += 2;
      continue;
    }

    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push({ type: "code", value: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    if (src.startsWith("**", i)) {
      const end = src.indexOf("**", i + 2);
      if (end > i + 2 && src[i + 2] !== " " && src[end - 1] !== " ") {
        flush();
        out.push({ type: "strong", children: parseInline(src.slice(i + 2, end)) });
        i = end + 2;
      } else {
        text += "**";
        i += 2;
      }
      continue;
    }

    if ((ch === "*" || ch === "_") && src[i + 1] !== " " && src[i + 1] !== undefined) {
      const opensWord = ch === "*" || i === 0 || !WORD.test(src[i - 1] ?? "");
      const end = opensWord ? closingEmphasis(src, i, ch) : -1;
      if (end > i + 1) {
        flush();
        out.push({ type: "em", children: parseInline(src.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }

    if (ch === "[") {
      const close = closingBracket(src, i);
      if (close > i && src[close + 1] === "(") {
        const paren = src.indexOf(")", close + 2);
        if (paren > close + 1) {
          const label = parseInline(src.slice(i + 1, close));
          const href = safeHref(src.slice(close + 2, paren));
          flush();
          if (href) out.push({ type: "link", href, children: label });
          else out.push(...label);
          i = paren + 1;
          continue;
        }
      }
    }

    text += ch;
    i++;
  }
  flush();
  return out;
}

const HEADING = /^(#{1,4})\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^\s{0,3}([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s{0,3}```/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;

const startsBlock = (line: string) =>
  HEADING.test(line) ||
  FENCE.test(line) ||
  QUOTE.test(line) ||
  RULE.test(line) ||
  LIST_ITEM.test(line);

export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;
  const line = (n: number) => lines[n] ?? "";

  while (i < lines.length) {
    const current = line(i);
    if (!current.trim()) {
      i++;
      continue;
    }

    if (FENCE.test(current)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s{0,3}```\s*$/.test(line(i))) body.push(line(i++));
      i++;
      blocks.push({ type: "code", value: body.join("\n") });
      continue;
    }

    const heading = HEADING.exec(current);
    if (heading) {
      const level = Math.max(2, (heading[1] ?? "").length) as 2 | 3 | 4;
      blocks.push({ type: "heading", level, children: parseInline(heading[2] ?? "") });
      i++;
      continue;
    }

    if (RULE.test(current)) {
      blocks.push({ type: "rule" });
      i++;
      continue;
    }

    if (QUOTE.test(current)) {
      const paragraphs: string[][] = [[]];
      while (i < lines.length && QUOTE.test(line(i))) {
        const text = (QUOTE.exec(line(i))?.[1] ?? "").trim();
        if (text) paragraphs[paragraphs.length - 1]?.push(text);
        else if (paragraphs[paragraphs.length - 1]?.length) paragraphs.push([]);
        i++;
      }
      blocks.push({
        type: "quote",
        paragraphs: paragraphs.filter((p) => p.length > 0).map((p) => parseInline(p.join(" "))),
      });
      continue;
    }

    const first = LIST_ITEM.exec(current);
    if (first) {
      const marker = first[1] ?? "-";
      const ordered = /\d/.test(marker);
      const items: string[] = [first[2] ?? ""];
      i++;
      while (i < lines.length) {
        const next = LIST_ITEM.exec(line(i));
        if (next && /\d/.test(next[1] ?? "") === ordered) {
          items.push(next[2] ?? "");
          i++;
          continue;
        }
        if (line(i).trim() && /^\s{2,}/.test(line(i)) && !next) {
          items[items.length - 1] += ` ${line(i).trim()}`;
          i++;
          continue;
        }
        // A blank line between items of the same list keeps the list going.
        if (!line(i).trim()) {
          let j = i;
          while (j < lines.length && !line(j).trim()) j++;
          const after = LIST_ITEM.exec(line(j));
          if (after && /\d/.test(after[1] ?? "") === ordered) {
            i = j;
            continue;
          }
        }
        break;
      }
      blocks.push({
        type: "list",
        ordered,
        start: ordered ? Number.parseInt(marker, 10) : 1,
        items: items.map((item) => parseInline(item.trim())),
      });
      continue;
    }

    const paragraph: string[] = [];
    while (
      i < lines.length &&
      line(i).trim() &&
      (paragraph.length === 0 || !startsBlock(line(i)))
    ) {
      paragraph.push(line(i).trim());
      i++;
    }
    blocks.push({ type: "paragraph", children: parseInline(paragraph.join(" ")) });
  }
  return blocks;
}

/** The plain text of some Markdown: for a description or a search snippet. */
export function markdownText(source: string): string {
  const text = (nodes: MarkdownInline[]): string =>
    nodes
      .map((n) => (n.type === "text" || n.type === "code" ? n.value : text(n.children)))
      .join("");
  return parseMarkdown(source)
    .map((b) => {
      switch (b.type) {
        case "heading":
        case "paragraph":
          return text(b.children);
        case "list":
          return b.items.map(text).join(" ");
        case "quote":
          return b.paragraphs.map(text).join(" ");
        case "code":
          return b.value;
        case "rule":
          return "";
      }
    })
    .filter(Boolean)
    .join(" ");
}
