import { ExternalLink, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { FilterTabs } from "@/components/shared/filter-tabs";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { publicEnv } from "@/lib/env/public";
import { HELP_STATUS_LABEL, type HelpStatus } from "@/modules/support";
import { adminListHelp } from "@/modules/support/server";

import { indiaDateTime } from "../_lib/format";
import { requireAdminPage } from "../_lib/require-admin";

export const metadata: Metadata = { title: "Help centre" };

const TABS = [
  ["articles", "Articles"],
  ["faqs", "Questions"],
  ["categories", "Categories"],
] as const;
type Tab = (typeof TABS)[number][0];

const NEW: Record<Tab, { href: string; label: string }> = {
  articles: { href: "/help/articles/new", label: "New article" },
  faqs: { href: "/help/faqs/new", label: "New question" },
  categories: { href: "/help/categories/new", label: "New category" },
};

function Status({ status }: { status: HelpStatus }) {
  return (
    <StatusBadge tone={status === "published" ? "success" : "neutral"}>
      {HELP_STATUS_LABEL[status]}
    </StatusBadge>
  );
}

const empty = (columns: number, text: string) => (
  <TableRow>
    <TableCell colSpan={columns} className="py-8 text-center text-muted-foreground">
      {text}
    </TableCell>
  </TableRow>
);

/** The help centre's content, drafts too (Task 12.3). */
async function Content({ tab }: { tab: Tab }) {
  const ctx = await requireAdminPage();
  const help = await adminListHelp(ctx.client);
  const categoryName = new Map(help.categories.map((c) => [c.id, c.name]));

  if (tab === "faqs") {
    return (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Question</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Updated</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {help.faqs.length === 0 && empty(4, "No questions yet.")}
          {help.faqs.map((f) => (
            <TableRow key={f.id}>
              <TableCell className="font-medium">
                <Link href={`/help/faqs/${f.id}`} className="hover:underline">
                  {f.question}
                </Link>
              </TableCell>
              <TableCell>{f.categoryId ? categoryName.get(f.categoryId) : "None"}</TableCell>
              <TableCell>
                <Status status={f.status} />
              </TableCell>
              <TableCell className="text-muted-foreground">
                {indiaDateTime.format(new Date(f.updatedAt))}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }

  if (tab === "categories") {
    return (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Category</TableHead>
            <TableHead>Address</TableHead>
            <TableHead className="text-right">Articles</TableHead>
            <TableHead className="text-right">Questions</TableHead>
            <TableHead className="text-right">Order</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {help.categories.length === 0 && empty(5, "No categories yet.")}
          {help.categories.map((c) => (
            <TableRow key={c.id}>
              <TableCell className="font-medium">
                <Link href={`/help/categories/${c.id}`} className="hover:underline">
                  {c.name}
                </Link>
              </TableCell>
              <TableCell className="font-mono text-xs text-muted-foreground">{c.slug}</TableCell>
              <TableCell className="text-right">{c.articleCount}</TableCell>
              <TableCell className="text-right">{c.faqCount}</TableCell>
              <TableCell className="text-right">{c.sort}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Article</TableHead>
          <TableHead>Category</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Topics</TableHead>
          <TableHead>Updated</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {help.articles.length === 0 && empty(5, "No articles yet.")}
        {help.articles.map((a) => (
          <TableRow key={a.id}>
            <TableCell className="font-medium">
              <Link href={`/help/articles/${a.id}`} className="hover:underline">
                {a.title}
              </Link>
            </TableCell>
            <TableCell>{a.category.name}</TableCell>
            <TableCell>
              <Status status={a.status} />
            </TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">
              {a.topics.join(", ") || "—"}
            </TableCell>
            <TableCell className="text-muted-foreground">
              {indiaDateTime.format(new Date(a.updatedAt))}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

async function HelpCentre({
  searchParams,
}: {
  searchParams: PageProps<"/super-admin/help">["searchParams"];
}) {
  const raw = (await searchParams).tab;
  const tab: Tab = TABS.some(([t]) => t === raw) ? (raw as Tab) : "articles";
  return (
    <>
      <PageHeader
        title="Help centre"
        description="Articles and questions every business sees at /help, and the help links in the app."
        actions={
          <>
            <Button asChild variant="outline">
              <a href={`${publicEnv.NEXT_PUBLIC_APP_URL}/help`} target="_blank" rel="noreferrer">
                <ExternalLink aria-hidden /> View it
              </a>
            </Button>
            <Button asChild>
              <Link href={NEW[tab].href}>
                <Plus aria-hidden /> {NEW[tab].label}
              </Link>
            </Button>
          </>
        }
      />
      <FilterTabs
        label="What to show"
        items={TABS.map(([t, label]) => ({
          href: t === "articles" ? "/help" : `/help?tab=${t}`,
          label,
          current: t === tab,
        }))}
      />
      <Suspense fallback={<TableSkeleton />}>
        <Content tab={tab} />
      </Suspense>
    </>
  );
}

export default function HelpCentrePage(props: PageProps<"/super-admin/help">) {
  return (
    <PageContainer>
      <Suspense fallback={<TableSkeleton />}>
        <HelpCentre searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
