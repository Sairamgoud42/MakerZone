import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

/** Previous / next through a list whose page is in the URL. Nothing for one page. */
export function Pagination({
  page,
  pages,
  href,
  previousLabel = "Previous",
  nextLabel = "Next",
  total,
}: {
  page: number;
  pages: number;
  /** The list's URL at a page, keeping its search and filters. */
  href: (page: number) => string;
  /** "Newer" / "Older" for lists by date. */
  previousLabel?: string;
  nextLabel?: string;
  /** Beside the page number, e.g. "212 invoices". */
  total?: string;
}) {
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-3 text-sm">
      {page > 1 ? (
        <Button asChild variant="outline" size="sm">
          <Link href={href(page - 1)}>
            <ChevronLeft aria-hidden /> {previousLabel}
          </Link>
        </Button>
      ) : (
        <span />
      )}
      <span className="text-muted-foreground tabular-nums">
        Page {page} of {pages}
        {total && ` · ${total}`}
      </span>
      {page < pages ? (
        <Button asChild variant="outline" size="sm">
          <Link href={href(page + 1)}>
            {nextLabel} <ChevronRight aria-hidden />
          </Link>
        </Button>
      ) : (
        <span />
      )}
    </nav>
  );
}
