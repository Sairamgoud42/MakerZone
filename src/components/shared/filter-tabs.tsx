import Link from "next/link";

/** One choice out of a few that filters the page through its URL. */
export function FilterTabs({
  label,
  items,
}: {
  label: string;
  items: readonly { href: string; label: string; current: boolean }[];
}) {
  return (
    <nav
      aria-label={label}
      className="w-fit max-w-full overflow-x-auto rounded-lg border bg-muted/60 p-0.5"
    >
      <ul className="flex w-max gap-0.5 text-sm">
        {items.map((item) => (
          <li key={item.label}>
            <Link
              href={item.href}
              aria-current={item.current ? "page" : undefined}
              className="flex h-7 items-center rounded-md px-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=page]:bg-card aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:shadow-xs"
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
