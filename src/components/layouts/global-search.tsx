"use client";

import { useQuery } from "@tanstack/react-query";
import { ContactRound, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { apiFetch } from "@/lib/query";
import { formatPhone } from "@/modules/customers";
import type { CustomerPage } from "@/modules/customers/server";

import type { NavLinkItem } from "./nav";
import { NavIcon } from "./nav-icon";

interface Props {
  tenantId: string;
  /** The pages this person can open. */
  pages: readonly NavLinkItem[];
  /** core.customer.view: the API refuses the search without it. */
  canSearchCustomers: boolean;
}

/** Jump to a page or a customer, from the top bar or with Ctrl / Cmd + K. */
export function GlobalSearch(props: Props) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <>
      <Button
        variant="outline"
        aria-label="Search"
        aria-keyshortcuts="Control+K Meta+K"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="w-8 justify-center px-0 font-normal text-muted-foreground lg:w-56 lg:justify-start lg:px-2.5"
      >
        <Search aria-hidden />
        <span className="hidden lg:inline">Search</span>
        <kbd className="ml-auto hidden rounded border bg-muted px-1.5 font-sans text-xs lg:inline">
          Ctrl K
        </kbd>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showCloseButton={false}
          aria-describedby={undefined}
          className="top-[12%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg"
        >
          <DialogTitle className="sr-only">Search</DialogTitle>
          <SearchPanel {...props} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function SearchPanel({
  tenantId,
  pages,
  canSearchCustomers,
  onDone,
}: Props & { onDone: () => void }) {
  const router = useRouter();
  const id = useId();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const text = query.trim();
  const term = useDebouncedValue(text, 250);
  const searching = canSearchCustomers && term.length >= 2;

  const customers = useQuery({
    queryKey: ["customers", tenantId, term],
    queryFn: ({ signal }) =>
      apiFetch<CustomerPage>(`/api/v1/customers?q=${encodeURIComponent(term)}&pageSize=6`, {
        signal,
        headers: { "x-tenant-id": tenantId },
      }),
    enabled: searching,
  });

  const lower = text.toLowerCase();
  const pageOptions = pages
    .filter((page) => page.label.toLowerCase().includes(lower))
    .map((page) => ({
      ...page,
      detail: null as string | null,
      icon: <NavIcon href={page.href} />,
    }));
  const customerOptions = (searching && text.length >= 2 ? (customers.data?.items ?? []) : []).map(
    (customer) => ({
      href: `/customers/${customer.id}`,
      label: customer.fullName,
      detail: formatPhone(customer.phone) || customer.email,
      icon: <ContactRound aria-hidden />,
    }),
  );
  const groups = [
    { title: "Pages", options: pageOptions },
    { title: "Customers", options: customerOptions },
  ].filter((group) => group.options.length > 0);
  const options = groups.flatMap((group) => group.options);
  const active = Math.min(index, options.length - 1);
  const optionId = (href: string) => `${id}${href}`;

  const go = (href: string) => {
    onDone();
    router.push(href);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (options.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (active + step + options.length) % options.length;
      setIndex(next);
      document
        .getElementById(optionId(options[next]!.href))
        ?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      go(options[active]!.href);
    }
  };

  const busy = canSearchCustomers && text.length >= 2 && (text !== term || customers.isFetching);
  const message = customers.isError
    ? "Customers couldn't be searched. Try again."
    : busy
      ? "Searching…"
      : options.length === 0
        ? "Nothing matches."
        : null;

  return (
    <>
      <div className="flex items-center gap-2 border-b px-3">
        <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          role="combobox"
          aria-label={canSearchCustomers ? "Search pages and customers" : "Search pages"}
          aria-expanded={options.length > 0}
          aria-controls={`${id}list`}
          aria-activedescendant={options[active] ? optionId(options[active].href) : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          placeholder={canSearchCustomers ? "Search pages and customers" : "Search pages"}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={onKeyDown}
          className="h-12 w-full min-w-0 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
        />
      </div>
      <div
        id={`${id}list`}
        role="listbox"
        aria-label="Results"
        className="max-h-80 overflow-y-auto"
      >
        {groups.map((group) => (
          <div key={group.title} role="group" aria-label={group.title} className="p-1.5">
            <p aria-hidden className="px-2 py-1 text-xs font-medium text-muted-foreground">
              {group.title}
            </p>
            {group.options.map((option) => {
              const selected = option === options[active];
              return (
                <div
                  key={option.href}
                  id={optionId(option.href)}
                  role="option"
                  aria-selected={selected}
                  onClick={() => go(option.href)}
                  onMouseMove={() => setIndex(options.indexOf(option))}
                  className="flex cursor-default items-center gap-2.5 rounded-lg px-2 py-2 aria-selected:bg-accent [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
                >
                  {option.icon}
                  <span className="truncate">{option.label}</span>
                  {option.detail && (
                    <span className="ml-auto truncate text-xs text-muted-foreground">
                      {option.detail}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <p role="status" className={message ? "px-4 py-3 text-muted-foreground" : "sr-only"}>
        {message}
      </p>
    </>
  );
}
