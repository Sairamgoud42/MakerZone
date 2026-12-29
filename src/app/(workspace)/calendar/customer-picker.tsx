"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { UserPlus, X } from "lucide-react";
import { useState } from "react";

import { UpgradeLink } from "@/components/shared/upgrade-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { apiFetch, isApiError } from "@/lib/query";
import type { CustomerPage } from "@/modules/customers/server";

export interface PickedCustomer {
  id: string;
  name: string;
  phone: string | null;
}

interface Props {
  tenantId: string;
  value: PickedCustomer | null;
  onChange: (customer: PickedCustomer | null) => void;
  canAdd: boolean;
}

/** Who the appointment is for: found by name or phone, or added on the spot. */
export function CustomerPicker({ tenantId, value, onChange, canAdd }: Props) {
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const term = useDebouncedValue(query.trim(), 250);

  const results = useQuery({
    queryKey: ["customers", tenantId, term],
    queryFn: ({ signal }) =>
      apiFetch<CustomerPage>(`/api/v1/customers?q=${encodeURIComponent(term)}&pageSize=6`, {
        signal,
        headers: { "x-tenant-id": tenantId },
      }),
    enabled: !value && term.length >= 2,
  });

  const pick = (customer: PickedCustomer) => {
    onChange(customer);
    setQuery("");
    setAdding(false);
  };

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
        <div className="flex flex-col">
          <span className="font-medium">{value.name}</span>
          {value.phone && <span className="text-muted-foreground">{value.phone}</span>}
        </div>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Change customer"
          onClick={() => onChange(null)}
        >
          <X aria-hidden />
        </Button>
      </div>
    );
  }
  if (adding) {
    return (
      <NewCustomer
        tenantId={tenantId}
        initial={query.trim()}
        onCreated={pick}
        onCancel={() => setAdding(false)}
      />
    );
  }
  return (
    <div className="relative">
      <Input
        id="booking-customer"
        type="search"
        placeholder="Find a customer by name or phone"
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && query) {
            e.stopPropagation();
            setQuery("");
          }
        }}
      />
      {term.length >= 2 && query.trim().length >= 2 && (
        <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-lg border bg-popover p-1 shadow-md">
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
                    onClick={() => pick({ id: c.id, name: c.fullName, phone: c.phone })}
                    className="flex w-full justify-between gap-3 rounded-md px-2 py-1.5 text-left hover:bg-muted"
                  >
                    <span>{c.fullName}</span>
                    <span className="text-muted-foreground">{c.phone ?? c.email ?? ""}</span>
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
  );
}

interface Created {
  id: string;
  fullName: string;
  phone: string | null;
}

/** Name and phone are enough to book; the rest can be added later. Not a form: it sits in one. */
function NewCustomer({
  tenantId,
  initial,
  onCreated,
  onCancel,
}: {
  tenantId: string;
  initial: string;
  onCreated: (customer: PickedCustomer) => void;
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
  const submit = () => {
    if (fullName.trim() && !create.isPending) create.mutate();
  };
  const enter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-3">
      <p className="font-medium">New customer</p>
      <div className="grid grid-cols-2 gap-2">
        <Input
          aria-label="New customer's name"
          placeholder="Name"
          autoFocus
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          onKeyDown={enter}
        />
        <Input
          aria-label="New customer's phone"
          placeholder="Phone"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          onKeyDown={enter}
        />
      </div>
      {create.error && (
        <p role="alert" className="text-destructive">
          {create.error.message} <UpgradeLink error={create.error} />{" "}
          {duplicate && (
            <button
              type="button"
              className="font-medium underline"
              onClick={() => onCreated({ id: duplicate.id, name: duplicate.name, phone: null })}
            >
              Book {duplicate.name}
            </button>
          )}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={create.isPending || !fullName.trim()}
          onClick={submit}
        >
          {create.isPending ? "Adding…" : "Add customer"}
        </Button>
      </div>
    </div>
  );
}
