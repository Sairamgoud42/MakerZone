"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { UserPlus, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { apiFetch, isApiError } from "@/lib/query";
import { GST_STATES, type BillCustomer, type BillState } from "@/modules/core";
import type { CustomerPage } from "@/modules/customers/server";

interface Props {
  tenantId: string;
  bill: BillState;
  registered: boolean;
  canSearch: boolean;
  canAdd: boolean;
  onChange: (patch: Partial<BillState>) => void;
}

const FIELD = "text-sm";

/**
 * Who the bill is for: a customer found by name or phone (or added on the
 * spot), else a walk-in with an optional name and phone. Business buyers add
 * their GSTIN, which also sets the place of supply.
 */
export function CustomerPanel({ tenantId, bill, registered, canSearch, canAdd, onChange }: Props) {
  const headers = { "x-tenant-id": tenantId };
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const term = useDebouncedValue(query.trim(), 250);

  const results = useQuery({
    queryKey: ["customers", tenantId, term],
    queryFn: ({ signal }) =>
      apiFetch<CustomerPage>(`/api/v1/customers?q=${encodeURIComponent(term)}&pageSize=6`, {
        signal,
        headers,
      }),
    enabled: canSearch && !bill.customer && term.length >= 2,
  });

  const select = (customer: BillCustomer) => {
    onChange({ customer, walkIn: { name: "", phone: "" } });
    setQuery("");
    setAdding(false);
  };

  return (
    <section aria-label="Customer" className="flex flex-col gap-2">
      {bill.customer ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
          <div className="flex flex-col">
            <span className="font-medium">{bill.customer.name}</span>
            {bill.customer.phone && (
              <span className="text-muted-foreground">{bill.customer.phone}</span>
            )}
          </div>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Remove customer"
            onClick={() => onChange({ customer: null })}
          >
            <X aria-hidden />
          </Button>
        </div>
      ) : (
        <>
          {canSearch && (
            <div className="relative">
              <Input
                type="search"
                aria-label="Find a customer"
                placeholder="Find a customer by name or phone"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setQuery("");
                }}
                className={FIELD}
              />
              {term.length >= 2 && query.trim().length >= 2 && (
                <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-lg border bg-popover p-1 text-sm shadow-md">
                  {results.isPending ? (
                    <p className="px-2 py-1.5 text-muted-foreground">Searching…</p>
                  ) : results.isError ? (
                    <p className="px-2 py-1.5 text-destructive">{results.error.message}</p>
                  ) : results.data.items.length === 0 ? (
                    <p className="px-2 py-1.5 text-muted-foreground">No customer matches.</p>
                  ) : (
                    <ul>
                      {results.data.items.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => select({ id: c.id, name: c.fullName, phone: c.phone })}
                            className="flex w-full justify-between gap-3 rounded-md px-2 py-1.5 text-left hover:bg-muted"
                          >
                            <span>{c.fullName}</span>
                            <span className="text-muted-foreground">
                              {c.phone ?? c.email ?? ""}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {canAdd && (
                    <button
                      type="button"
                      onClick={() => setAdding(true)}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted"
                    >
                      <UserPlus aria-hidden className="size-4" />
                      Add “{term}” as a new customer
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {adding ? (
            <NewCustomer
              tenantId={tenantId}
              initial={query.trim()}
              onCreated={select}
              onCancel={() => setAdding(false)}
            />
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Input
                aria-label="Walk-in name"
                placeholder="Walk-in name (optional)"
                value={bill.walkIn.name}
                onChange={(e) => onChange({ walkIn: { ...bill.walkIn, name: e.target.value } })}
                className={FIELD}
              />
              <Input
                aria-label="Walk-in phone"
                placeholder="Phone (optional)"
                inputMode="tel"
                value={bill.walkIn.phone}
                onChange={(e) => onChange({ walkIn: { ...bill.walkIn, phone: e.target.value } })}
                className={FIELD}
              />
            </div>
          )}
        </>
      )}

      {registered && (
        <details className="text-sm" open={Boolean(bill.buyerGstin || bill.placeOfSupply)}>
          <summary className="cursor-pointer text-muted-foreground">
            Business customer (GSTIN) or another state
          </summary>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Input
              aria-label="Buyer's GSTIN"
              placeholder="Buyer's GSTIN"
              value={bill.buyerGstin}
              onChange={(e) => onChange({ buyerGstin: e.target.value.toUpperCase() })}
              className={FIELD}
            />
            <NativeSelect
              className="w-full"
              aria-label="Place of supply"
              value={bill.placeOfSupply}
              onChange={(e) => onChange({ placeOfSupply: e.target.value })}
            >
              <NativeSelectOption value="">
                Place of supply: from GSTIN or branch
              </NativeSelectOption>
              {GST_STATES.map((s) => (
                <NativeSelectOption key={s.code} value={s.code}>
                  {s.code} · {s.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </details>
      )}
    </section>
  );
}

interface Created {
  id: string;
  fullName: string;
  phone: string | null;
}

/** Name and phone are enough at the counter; the rest can be added later. */
function NewCustomer({
  tenantId,
  initial,
  onCreated,
  onCancel,
}: {
  tenantId: string;
  initial: string;
  onCreated: (customer: BillCustomer) => void;
  onCancel: () => void;
}) {
  const looksLikePhone = /^[+\d][\d\s-]{5,}$/.test(initial);
  const [fullName, setFullName] = useState(looksLikePhone ? "" : initial);
  const [phone, setPhone] = useState(looksLikePhone ? initial : "");
  const create = useMutation({
    mutationFn: () =>
      apiFetch<Created>("/api/v1/customers", {
        method: "POST",
        headers: { "x-tenant-id": tenantId },
        json: { fullName, ...(phone.trim() ? { phone } : {}) },
      }),
    onSuccess: (c) => onCreated({ id: c.id, name: c.fullName, phone: c.phone }),
  });
  const duplicate =
    isApiError(create.error) && create.error.code === "CONFLICT"
      ? (create.error.details?.duplicate as { id: string; name: string } | undefined)
      : undefined;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
      className="flex flex-col gap-2 rounded-xl border bg-card p-3 text-sm"
    >
      <p className="font-medium">New customer</p>
      <div className="grid grid-cols-2 gap-2">
        <Input
          aria-label="New customer's name"
          placeholder="Name"
          required
          autoFocus
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className={FIELD}
        />
        <Input
          aria-label="New customer's phone"
          placeholder="Phone"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className={FIELD}
        />
      </div>
      {create.error && (
        <p role="alert" className="text-destructive">
          {create.error.message}{" "}
          {duplicate && (
            <button
              type="button"
              className="font-medium underline"
              onClick={() => onCreated({ id: duplicate.id, name: duplicate.name, phone: null })}
            >
              Bill {duplicate.name}
            </button>
          )}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={create.isPending || !fullName.trim()}>
          {create.isPending ? "Adding…" : "Add and bill"}
        </Button>
      </div>
    </form>
  );
}
