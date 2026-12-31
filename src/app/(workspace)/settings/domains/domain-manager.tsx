"use client";

import { Check, Copy, Globe, RefreshCw, Star, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { DomainStatusBadge } from "@/components/domains/domain-status";
import { applyActionError } from "@/components/forms/apply-action-error";
import { FormError } from "@/components/forms/form-error";
import { FormField } from "@/components/forms/form-field";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { UpgradeLink } from "@/components/shared/upgrade-link";
import { Button } from "@/components/ui/button";
import type { ActionError } from "@/lib/http/action-result";
import { dnsInstructions, type CustomDomain } from "@/modules/tenants";

import {
  addDomainAction,
  checkDomainAction,
  removeDomainAction,
  setPrimaryDomainAction,
} from "./actions";

// ── Adding one ────────────────────────────────────────────────────────────
export function AddDomainForm({
  full,
  limit,
  platformDomain,
}: {
  /** The plan's domains are all used. */
  full: boolean;
  limit: number;
  platformDomain: string;
}) {
  const [pending, startTransition] = useTransition();
  const [quotaError, setQuotaError] = useState<ActionError | null>(null);
  const form = useForm<{ hostname: string }>({ defaultValues: { hostname: "" } });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      setQuotaError(null);
      const result = await addDomainAction(values);
      if (!result.ok) {
        if (result.error.code === "QUOTA_EXCEEDED") setQuotaError(result.error);
        applyActionError(form, result.error);
        return;
      }
      form.reset({ hostname: "" });
      toast.success("Domain added. Now add the records below at your domain provider.");
    }),
  );

  if (full) {
    return (
      <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
        You have added {limit} of {limit} {limit === 1 ? "domain" : "domains"} your plan allows.
        Remove one to add another.
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <FormError message={errors.root?.server?.message} />
      {quotaError && (
        <p className="text-sm">
          <UpgradeLink error={quotaError} />
        </p>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="flex-1">
          <FormField
            label="Domain"
            placeholder="book.yourbusiness.com"
            autoComplete="off"
            spellCheck={false}
            hint={`A domain you own, not a ${platformDomain} address. A subdomain like book. is easiest.`}
            error={errors.hostname?.message}
            {...form.register("hostname", {
              required: "Enter a domain, such as book.yourbusiness.com.",
            })}
          />
        </div>
        <Button type="submit" disabled={pending} className="sm:mt-6">
          {pending ? "Adding…" : "Add domain"}
        </Button>
      </div>
    </form>
  );
}

// ── The list ──────────────────────────────────────────────────────────────
function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it instead.");
    }
  };
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-7 shrink-0"
      aria-label={`Copy ${label}`}
      onClick={copy}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
    </Button>
  );
}

function DnsRecords({ domain }: { domain: CustomDomain }) {
  const steps = dnsInstructions(domain);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        Add {steps.length === 1 ? "this record" : "these records"} where you manage the
        domain&apos;s DNS (often where you bought it).
        {!domain.dnsRecords &&
          " We show the record that points the domain here once we have found the TXT record."}
      </p>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Type
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Name
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Value
              </th>
            </tr>
          </thead>
          <tbody>
            {steps.map((step) => (
              <tr key={`${step.type}-${step.name}`} className="border-t align-top">
                <td className="px-3 py-2 font-mono">{step.type}</td>
                <td className="px-3 py-2">
                  <span className="flex items-start gap-1">
                    <span className="font-mono break-all">{step.host ?? step.name}</span>
                    <CopyValue value={step.host ?? step.name} label={`${step.type} name`} />
                  </span>
                  {step.host && step.host !== "@" && (
                    <span className="block text-xs break-all text-muted-foreground">
                      {step.name}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">
                  {step.values.map((value) => (
                    <span key={value} className="flex items-start gap-1">
                      <span className="font-mono break-all">{value}</span>
                      <CopyValue value={value} label={`${step.type} value`} />
                    </span>
                  ))}
                  <span className="block text-xs text-muted-foreground">{step.purpose}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DomainCard({
  domain,
  freeAddress,
  canManage,
  when,
}: {
  domain: CustomDomain;
  freeAddress: string;
  canManage: boolean;
  when: Intl.DateTimeFormat;
}) {
  const [pending, startTransition] = useTransition();
  const run = (action: () => Promise<{ ok: boolean; error?: ActionError }>, done: string) =>
    startTransition(async () => {
      const result = await action();
      if (result.ok) toast.success(done);
      else toast.error(result.error?.message ?? "Something went wrong.");
    });

  const removing = domain.status === "removing";
  const working = domain.status === "active";
  const showRecords = !removing && !working;

  return (
    <li className="flex flex-col gap-4 rounded-xl border p-4" data-testid="custom-domain">
      <div className="flex flex-wrap items-center gap-2">
        <Globe aria-hidden className="size-4 text-muted-foreground" />
        <span className="font-mono text-sm font-medium break-all">{domain.hostname}</span>
        <DomainStatusBadge status={domain.status} />
        {domain.isPrimary && (
          <StatusBadge tone="brand" icon={Star}>
            Main address
          </StatusBadge>
        )}
      </div>

      {domain.lastError && !removing && (
        <p
          role="status"
          className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm"
        >
          {domain.lastError}
        </p>
      )}
      {working && (
        <p className="text-sm text-muted-foreground">
          Your site opens at{" "}
          <a
            href={`https://${domain.hostname}`}
            target="_blank"
            rel="noreferrer"
            className="font-medium underline underline-offset-4"
          >
            https://{domain.hostname}
          </a>
          .{" "}
          {domain.isPrimary
            ? `Visitors to ${freeAddress} are sent here.`
            : `Make it the main address to send visitors of ${freeAddress} here.`}
        </p>
      )}
      {domain.status === "inactive" && (
        <p className="text-sm text-muted-foreground">
          We stopped using this domain after several failed checks. Fix the records below; it starts
          working again by itself once a check passes.
        </p>
      )}

      {showRecords && <DnsRecords domain={domain} />}
      {working && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">DNS records</summary>
          <div className="mt-3">
            <DnsRecords domain={domain} />
          </div>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {domain.lastCheckedAt && (
          <span className="mr-auto text-xs text-muted-foreground">
            Last checked {when.format(new Date(domain.lastCheckedAt))}
          </span>
        )}
        {canManage && !removing && (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => run(() => checkDomainAction(domain.id), "Checked.")}
            >
              <RefreshCw aria-hidden />
              Check now
            </Button>
            {working && !domain.isPrimary && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() =>
                  run(
                    () => setPrimaryDomainAction({ domainId: domain.id }),
                    `${domain.hostname} is now your main address.`,
                  )
                }
              >
                <Star aria-hidden />
                Make main address
              </Button>
            )}
            {domain.isPrimary && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() =>
                  run(
                    () => setPrimaryDomainAction({ domainId: null }),
                    `${freeAddress} is your main address again.`,
                  )
                }
              >
                Use {freeAddress} as the main address
              </Button>
            )}
            <ConfirmDialog
              trigger={
                <Button type="button" variant="ghost" size="sm" disabled={pending}>
                  <Trash2 aria-hidden />
                  Remove
                </Button>
              }
              title={`Remove ${domain.hostname}?`}
              description={
                working
                  ? `Your site stops opening at ${domain.hostname} straight away. ${freeAddress} keeps working.`
                  : `You can add it again later. ${freeAddress} keeps working.`
              }
              confirmLabel="Remove domain"
              onConfirm={async () => {
                const result = await removeDomainAction(domain.id);
                if (result.ok) toast.success(`${domain.hostname} removed.`);
                else toast.error(result.error.message);
              }}
            />
          </>
        )}
        {removing && (
          <span className="text-xs text-muted-foreground">
            Taking it off our hosting. This takes a few minutes.
          </span>
        )}
      </div>
    </li>
  );
}

export function DomainList({
  domains,
  freeAddress,
  canManage,
  timeZone,
}: {
  domains: CustomDomain[];
  freeAddress: string;
  canManage: boolean;
  timeZone: string;
}) {
  if (domains.length === 0) {
    return <EmptyState icon={Globe}>No domains yet. Your site opens at {freeAddress}.</EmptyState>;
  }
  const when = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  return (
    <ul className="flex flex-col gap-4">
      {domains.map((domain) => (
        <DomainCard
          key={domain.id}
          domain={domain}
          freeAddress={freeAddress}
          canManage={canManage}
          when={when}
        />
      ))}
    </ul>
  );
}
