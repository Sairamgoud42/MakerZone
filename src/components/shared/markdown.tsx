import Link from "next/link";
import type { ReactNode } from "react";

import { parseMarkdown, type MarkdownBlock, type MarkdownInline } from "@/lib/markdown";
import { cn } from "@/lib/utils";

function inline(nodes: readonly MarkdownInline[]): ReactNode[] {
  return nodes.map((node, i) => {
    switch (node.type) {
      case "text":
        return node.value;
      case "code":
        return (
          <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">
            {node.value}
          </code>
        );
      case "strong":
        return (
          <strong key={i} className="font-semibold">
            {inline(node.children)}
          </strong>
        );
      case "em":
        return <em key={i}>{inline(node.children)}</em>;
      case "link":
        return node.href.startsWith("/") || node.href.startsWith("#") ? (
          <Link key={i} href={node.href} className="font-medium text-primary underline">
            {inline(node.children)}
          </Link>
        ) : (
          <a
            key={i}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-primary underline"
          >
            {inline(node.children)}
          </a>
        );
    }
  });
}

function block(node: MarkdownBlock, i: number): ReactNode {
  switch (node.type) {
    case "heading": {
      const Heading = `h${node.level}` as "h2" | "h3" | "h4";
      return (
        <Heading
          key={i}
          className={cn(
            "font-semibold tracking-tight",
            node.level === 2 ? "mt-3 text-lg" : node.level === 3 ? "mt-2 text-base" : "text-sm",
          )}
        >
          {inline(node.children)}
        </Heading>
      );
    }
    case "paragraph":
      return <p key={i}>{inline(node.children)}</p>;
    case "list": {
      const items = node.items.map((item, j) => <li key={j}>{inline(item)}</li>);
      return node.ordered ? (
        <ol
          key={i}
          start={node.start === 1 ? undefined : node.start}
          className="list-decimal space-y-1 pl-6"
        >
          {items}
        </ol>
      ) : (
        <ul key={i} className="list-disc space-y-1 pl-6">
          {items}
        </ul>
      );
    }
    case "quote":
      return (
        <blockquote
          key={i}
          className="flex flex-col gap-2 border-l-4 border-primary/40 bg-muted/40 py-2 pr-3 pl-4"
        >
          {node.paragraphs.map((p, j) => (
            <p key={j}>{inline(p)}</p>
          ))}
        </blockquote>
      );
    case "code":
      return (
        <pre key={i} className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">
          <code>{node.value}</code>
        </pre>
      );
    case "rule":
      return <hr key={i} className="border-border" />;
  }
}

/**
 * Help centre Markdown (Task 12.3), rendered as elements: never as HTML.
 * See src/lib/markdown.ts for what it supports.
 */
export function Markdown({ source, className }: { source: string; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-3 text-sm leading-relaxed", className)}>
      {parseMarkdown(source).map(block)}
    </div>
  );
}
