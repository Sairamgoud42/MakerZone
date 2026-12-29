"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";

import {
  CONSULTATION_KINDS,
  CONSULTATION_KIND_LABELS,
  type ConsultationKind,
} from "@/modules/clinic";
import { formatDuration, formatMoney } from "@/modules/core";

import { setConsultationTypeAction } from "./actions";

export interface ConsultationService {
  id: string;
  name: string;
  durationMin: number;
  price: number;
  kind: ConsultationKind | null;
}

/** Every service, with the kind of consultation it is. Saved as soon as it's chosen. */
export function ConsultationTypeList({
  services,
  currency,
  canManage,
}: {
  services: ConsultationService[];
  currency: string;
  canManage: boolean;
}) {
  return (
    <ul className="divide-y rounded-lg border" aria-label="Services">
      {services.map((s) => (
        <Row key={s.id} service={s} currency={currency} canManage={canManage} />
      ))}
    </ul>
  );
}

function Row({
  service,
  currency,
  canManage,
}: {
  service: ConsultationService;
  currency: string;
  canManage: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [kind, setKind] = useOptimistic(service.kind);
  const [problem, setProblem] = useState<string | null>(null);

  const choose = (value: string) =>
    startTransition(async () => {
      const next = value === "" ? null : (value as ConsultationKind);
      setKind(next);
      setProblem(null);
      const result = await setConsultationTypeAction(service.id, next);
      if (!result.ok) setProblem(result.error.message);
    });

  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
      <div className="flex min-w-0 flex-1 flex-col">
        <Link href={`/services/${service.id}`} className="font-medium hover:underline">
          {service.name}
        </Link>
        <span className="text-muted-foreground">
          {formatDuration(service.durationMin)} · {formatMoney(service.price, currency)}
        </span>
        {problem && (
          <span role="alert" className="text-destructive">
            {problem}
          </span>
        )}
      </div>
      {canManage ? (
        <select
          aria-label={`Kind of consultation: ${service.name}`}
          value={kind ?? ""}
          disabled={pending}
          onChange={(e) => choose(e.target.value)}
          className="h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"
        >
          <option value="">Not a consultation</option>
          {CONSULTATION_KINDS.map((k) => (
            <option key={k} value={k}>
              {CONSULTATION_KIND_LABELS[k]}
            </option>
          ))}
        </select>
      ) : (
        <span className="text-muted-foreground">
          {kind ? CONSULTATION_KIND_LABELS[kind] : "Not a consultation"}
        </span>
      )}
    </li>
  );
}
