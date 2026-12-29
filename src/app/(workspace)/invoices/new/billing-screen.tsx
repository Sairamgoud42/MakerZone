"use client";

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useReducer, useRef, useState, useTransition } from "react";

import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import type { ActionError } from "@/lib/http";
import { apiFetch } from "@/lib/query";
import {
  billProblem,
  billReducer,
  emptyBill,
  invoiceBody,
  lineProblem,
  membershipLineProblem,
  needsApprovalCode,
  packageLineProblem,
  packageUnits,
  previewBody,
  type BillState,
  type CatalogueMembership,
  type CataloguePackage,
  type CatalogueService,
} from "@/modules/core";
import type { BillCreated, TaxResult } from "@/modules/core/server";
import type { CustomerMembership } from "@/modules/salon";

import { createBillAction } from "../actions";
import { BillDone } from "./bill-done";
import { BillLines } from "./bill-lines";
import { Catalogue } from "./catalogue";
import { Checkout, FIRST_PAYMENT, type PaymentRow } from "./checkout";
import { CustomerPanel } from "./customer-panel";
import { HeldMemberships } from "./held-memberships";

export interface BillingScreenProps {
  tenantId: string;
  currency: string;
  defaultBranchId: string;
  branches: { id: string; name: string; registered: boolean }[];
  services: CatalogueService[];
  /** On sale, with the Salon module (Task 11.1). */
  packages: CataloguePackage[];
  /** On sale, with the Salon module (Task 11.2). */
  memberships: CatalogueMembership[];
  categories: { id: string; name: string }[];
  staff: { id: string; name: string; branchIds: string[] }[];
  taxRates: { id: string; label: string }[];
  /** Discounts above this % need approval; null: no limit. */
  approvalLimit: number | null;
  can: {
    approve: boolean;
    takePayment: boolean;
    searchCustomers: boolean;
    addCustomers: boolean;
    /** See what the customer paid for before, and use it. */
    useMemberships: boolean;
  };
}

const approvalDetail = (error: ActionError | null) =>
  (error?.details?.approval as { limit: number } | undefined) ?? null;

/**
 * Counter billing (Task 6.10): tap services (or add custom items), pick the
 * customer, see the engine's totals as the bill changes, then Charge (save
 * and record the payment) or Save (pay later). Every amount shown comes from
 * the GST engine; the saved invoice is computed by the database again.
 */
export function BillingScreen(props: BillingScreenProps) {
  const { tenantId, currency, branches, services, packages, memberships, categories, staff } =
    props;
  const { taxRates, can } = props;
  const queryClient = useQueryClient();
  const servicesById = useMemo(() => new Map(services.map((s) => [s.id, s])), [services]);
  const packagesById = useMemo(() => new Map(packages.map((p) => [p.id, p])), [packages]);
  const membershipsById = useMemo(() => new Map(memberships.map((m) => [m.id, m])), [memberships]);
  const [bill, dispatch] = useReducer(billReducer, props.defaultBranchId, (branchId) =>
    emptyBill(branchId, ""),
  );
  // The bill's idempotency key: made on the first Charge (never during render)
  // and kept for retries until the bill is saved.
  const key = useRef<string | null>(null);
  const [payLater, setPayLater] = useState(false);
  const [payments, setPayments] = useState<PaymentRow[]>(FIRST_PAYMENT);
  const [cashGiven, setCashGiven] = useState("");
  const [error, setError] = useState<ActionError | null>(null);
  const [done, setDone] = useState<BillCreated | null>(null);
  const [pending, startTransition] = useTransition();

  const body = useMemo(
    () => previewBody(bill, servicesById, packagesById, membershipsById),
    [bill, servicesById, packagesById, membershipsById],
  );
  const sent = useDebouncedValue(body, 250);
  const preview = useQuery({
    queryKey: ["bill-preview", tenantId, sent],
    queryFn: ({ signal }) =>
      apiFetch<TaxResult>("/api/v1/tax/calculate", {
        method: "POST",
        json: sent,
        signal,
        headers: { "x-tenant-id": tenantId },
      }),
    enabled: sent !== null,
    placeholderData: keepPreviousData,
  });
  const result = body !== null ? preview.data : undefined;
  const updating = body !== null && (body !== sent || preview.isFetching);

  // What the customer paid for before and can use today.
  const customerId = bill.customer?.id;
  const held = useQuery({
    queryKey: ["customer-memberships", tenantId, customerId],
    queryFn: ({ signal }) =>
      apiFetch<{ data: CustomerMembership[] }>(
        `/api/v1/customers/${customerId}/memberships?usable=true`,
        { signal, headers: { "x-tenant-id": tenantId } },
      ).then((r) => r.data),
    enabled: can.useMemberships && customerId !== undefined,
  });
  const balances = (held.data ?? []).flatMap((m) =>
    m.kind === "value" && m.balance !== null
      ? [{ id: m.id, name: m.name, balance: m.balance }]
      : [],
  );

  const branch = branches.find((b) => b.id === bill.branchId) ?? branches[0];
  const branchStaff = staff.filter((s) => s.branchIds.includes(bill.branchId));
  const problem =
    billProblem(bill) ??
    bill.lines
      .map((l) => {
        if (l.membershipId) {
          return membershipLineProblem(
            l,
            membershipsById.get(l.membershipId),
            bill.customer !== null,
          );
        }
        if (!l.packageId) {
          return lineProblem(
            l,
            l.serviceId ? servicesById.get(l.serviceId) : undefined,
            bill.branchId,
          );
        }
        const pkg = packagesById.get(l.packageId);
        return packageLineProblem(l, pkg && packageUnits(pkg, servicesById, bill.branchId));
      })
      .find((p) => p !== null) ??
    null;

  const rejected = approvalDetail(error);
  const approval =
    rejected ||
    (result && needsApprovalCode(result.discountPercent, props.approvalLimit, can.approve))
      ? {
          limit: rejected?.limit ?? props.approvalLimit,
          message: rejected ? (error?.message ?? null) : null,
        }
      : null;

  const set = (patch: Partial<BillState>) => {
    // Typing the approval code keeps the reason it was asked for on screen.
    if (!("approvalCode" in patch)) setError(null);
    // A balance pays only its own customer's bills.
    if ("customer" in patch && payments.some((p) => p.customerMembershipId)) {
      setPayments(FIRST_PAYMENT);
    }
    dispatch({ type: "set", patch });
  };

  const charge = () => {
    setError(null);
    const paying = can.takePayment && !payLater;
    key.current ??= crypto.randomUUID();
    const invoice = invoiceBody({ ...bill, key: key.current });
    startTransition(async () => {
      const response = await createBillAction({
        invoice,
        payments: paying
          ? payments.map((p) => ({
              method: p.method,
              amount: p.amount,
              reference: p.reference,
              ...(p.customerMembershipId ? { customerMembershipId: p.customerMembershipId } : {}),
            }))
          : [],
      });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      key.current = null;
      setDone(response.data);
      if (can.useMemberships) {
        void queryClient.invalidateQueries({ queryKey: ["customer-memberships", tenantId] });
      }
    });
  };

  const nextBill = () => {
    dispatch({ type: "reset", branchId: bill.branchId, key: "" });
    setPayLater(false);
    setPayments(FIRST_PAYMENT);
    setCashGiven("");
    setError(null);
    setDone(null);
  };

  if (done) return <BillDone bill={done} onNext={nextBill} />;

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_28rem]">
      <Catalogue
        services={servicesById}
        packages={packages}
        memberships={memberships}
        categories={categories}
        branchId={bill.branchId}
        currency={currency}
        onAdd={(service) => {
          setError(null);
          dispatch({ type: "addService", service });
        }}
        onAddPackage={(pkg) => {
          setError(null);
          dispatch({ type: "addPackage", package: pkg });
        }}
        onAddMembership={(membership) => {
          setError(null);
          dispatch({ type: "addMembership", membership });
        }}
        onCustom={() => {
          setError(null);
          dispatch({ type: "addCustom", taxRateId: null });
        }}
      />

      <div className="flex flex-col gap-4 lg:sticky lg:top-18 lg:max-h-[calc(100dvh-5.5rem)] lg:overflow-y-auto lg:pr-1">
        {branches.length > 1 && (
          <NativeSelect
            aria-label="Branch"
            value={bill.branchId}
            onChange={(e) => set({ branchId: e.target.value })}
          >
            {branches.map((b) => (
              <NativeSelectOption key={b.id} value={b.id}>
                {b.name}
                {b.registered ? "" : " (no GSTIN)"}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
        <CustomerPanel
          tenantId={tenantId}
          bill={bill}
          registered={branch.registered}
          canSearch={can.searchCustomers}
          canAdd={can.addCustomers}
          onChange={set}
        />
        {bill.customer && can.useMemberships && (
          <HeldMemberships
            memberships={held.data}
            error={held.isError ? held.error.message : null}
            services={servicesById}
            branchId={bill.branchId}
            currency={currency}
            onUse={(service, membership) => {
              setError(null);
              dispatch({ type: "useSession", service, membership });
            }}
          />
        )}
        <BillLines
          lines={bill.lines}
          services={servicesById}
          packages={packagesById}
          memberships={membershipsById}
          hasCustomer={bill.customer !== null}
          branchId={bill.branchId}
          staff={branchStaff}
          taxRates={taxRates}
          results={result?.lines}
          currency={currency}
          dispatch={(action) => {
            setError(null);
            dispatch(action);
          }}
        />
        <Checkout
          bill={bill}
          result={result}
          updating={updating}
          previewError={body !== null && preview.isError ? preview.error.message : null}
          currency={currency}
          approval={approval}
          canTakePayment={can.takePayment}
          payLater={payLater}
          payments={payments}
          balances={balances}
          cashGiven={cashGiven}
          problem={problem}
          error={error && !rejected ? error.message : null}
          pending={pending}
          onBill={set}
          onPayLater={setPayLater}
          onPayments={setPayments}
          onCashGiven={setCashGiven}
          onCharge={charge}
        />
      </div>
    </div>
  );
}
