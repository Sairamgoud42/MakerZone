"use client";

import { Button } from "@/components/ui/button";
import { formatMoney, priceAtBranch, type CatalogueService } from "@/modules/core";
import type { CustomerMembership } from "@/modules/salon";

const DATE = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });

/**
 * What the customer paid for before and can use today (Task 11.2): sessions
 * are added to the bill at no charge, a balance is chosen under Payment.
 */
export function HeldMemberships({
  memberships,
  error,
  services,
  branchId,
  currency,
  onUse,
}: {
  memberships: readonly CustomerMembership[] | undefined;
  error: string | null;
  services: ReadonlyMap<string, CatalogueService>;
  branchId: string;
  currency: string;
  onUse: (
    service: { id: string; name: string },
    membership: { id: string; name: string; left: number },
  ) => void;
}) {
  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Couldn&apos;t load the customer&apos;s memberships: {error}
      </p>
    );
  }
  if (!memberships || memberships.length === 0) return null;
  return (
    <section
      aria-label="Customer's memberships"
      className="flex flex-col gap-2 rounded-lg border px-3 py-2 text-sm"
    >
      {memberships.map((m) => (
        <div key={m.id} className="flex flex-col gap-1">
          <div className="flex flex-wrap justify-between gap-x-3">
            <span className="font-medium">{m.name}</span>
            <span className="text-muted-foreground">
              until {DATE.format(new Date(`${m.expiresOn}T00:00:00Z`))}
            </span>
          </div>
          {m.kind === "value" ? (
            <span className="text-muted-foreground">
              {formatMoney(m.balance ?? 0, currency)} left: choose it under Payment
            </span>
          ) : (
            m.services
              .filter((s) => s.sessions > s.used)
              .map((s) => {
                const service = services.get(s.serviceId);
                const offered = service && priceAtBranch(service, branchId) !== null;
                const left = s.sessions - s.used;
                return (
                  <div key={s.serviceId} className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      {s.name}: {left} of {s.sessions} left
                    </span>
                    {offered ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Use a session of ${s.name} from ${m.name}`}
                        onClick={() =>
                          onUse({ id: s.serviceId, name: s.name }, { id: m.id, name: m.name, left })
                        }
                      >
                        Use
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">Not offered here</span>
                    )}
                  </div>
                );
              })
          )}
        </div>
      ))}
    </section>
  );
}
