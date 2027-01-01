/**
 * Forms on public pages (sign-in, sign-up, business sites) say how they're
 * sent. React handles them after hydration; a submit before that is the
 * browser's own, and a form without a method is sent as GET, with every field
 * (passwords, phone numbers, codes) in the URL, the history and the logs. ZAP
 * found this (rule 10024). With method="post" an early submit just shows the
 * page again: Next.js renders a form POST that isn't a Server Action as a
 * normal request.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const PUBLIC = ["src/app/(auth)", "src/app/sites"];

const files = PUBLIC.flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"))
    .map((f) => join(dir, f)),
);

/** Each `<form …>` opening tag (attributes can span lines; `>` inside `{…}` is skipped). */
function formTags(source: string): string[] {
  const tags: string[] = [];
  for (const match of source.matchAll(/<form[\s>]/g)) {
    let depth = 0;
    let i = match.index + 5;
    for (; i < source.length; i++) {
      const c = source[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    tags.push(source.slice(match.index, i + 1));
  }
  return tags;
}

describe("public forms", () => {
  it("are found", () => {
    expect(files.length).toBeGreaterThan(10);
    expect(files.flatMap((f) => formTags(readFileSync(f, "utf8"))).length).toBeGreaterThan(5);
  });

  it("are sent as POST, or by a Server Action, never as GET by default", () => {
    const missing = files.flatMap((file) =>
      formTags(readFileSync(file, "utf8"))
        .filter((tag) => !/\s(method|action)=/.test(tag))
        .map((tag) => `${file}: ${tag.split("\n")[0]}`),
    );
    expect(missing).toEqual([]);
  });

  it("finds a form without a method", () => {
    expect(formTags('<form\n  onSubmit={(e) => { if (a > b) go(); }}\n  className="x"\n>')).toEqual(
      ['<form\n  onSubmit={(e) => { if (a > b) go(); }}\n  className="x"\n>'],
    );
  });
});
