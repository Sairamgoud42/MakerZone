/**
 * The billing screen in a browser-like DOM: the GST engine preview (the API)
 * and the Server Action are mocked; everything else is the real screen.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/query";
import type { BillCreated, TaxResult } from "@/modules/core/server";

import { createBillAction } from "../actions";
import { BillingScreen, type BillingScreenProps } from "./billing-screen";

vi.mock("../actions", () => ({ createBillAction: vi.fn() }));
vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const MAIN = "0f8fad5b-d9cb-469f-a165-70867728950e";
const HAIRCUT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const props: BillingScreenProps = {
  tenantId: "t-1",
  currency: "INR",
  defaultBranchId: MAIN,
  branches: [{ id: MAIN, name: "Main", registered: true }],
  services: [
    {
      id: HAIRCUT,
      name: "Haircut",
      categoryId: null,
      price: 1000,
      taxRateId: "r-18",
      priceIncludesTax: null,
      branches: [],
    },
  ],
  packages: [],
  memberships: [],
  categories: [],
  staff: [{ id: "s-1", name: "Meera", branchIds: [MAIN] }],
  taxRates: [{ id: "r-18", label: "GST 18% · 18%" }],
  approvalLimit: 10,
  can: {
    approve: false,
    takePayment: true,
    searchCustomers: true,
    addCustomers: true,
    useMemberships: false,
  },
};

function engine(overrides: Partial<TaxResult> = {}): TaxResult {
  return {
    docType: "tax_invoice",
    supply: "intra",
    placeOfSupply: "29",
    rounding: "line",
    lines: [
      {
        index: 0,
        unitPrice: 1000,
        qty: 1,
        gross: 1000,
        discount: 0,
        taxable: 1000,
        taxRateId: "r-18",
        rate: 18,
        cessRate: 0,
        priceIncludesTax: false,
        cgst: 90,
        sgst: 90,
        igst: 0,
        cess: 0,
        total: 1180,
      },
    ],
    grossTotal: 1000,
    invoiceDiscount: 0,
    discountPercent: 0,
    subtotal: 1000,
    discountTotal: 0,
    cgstTotal: 90,
    sgstTotal: 90,
    igstTotal: 0,
    cessTotal: 0,
    taxTotal: 180,
    total: 1180,
    roundOff: 0,
    grandTotal: 1180,
    breakup: [],
    ...overrides,
  };
}

const saved: BillCreated = {
  id: "inv-1",
  invoiceNumber: "INV/26-27/0007",
  docType: "tax_invoice",
  grandTotal: 1180,
  amountPaid: 1180,
  balance: 0,
  status: "paid",
  currency: "INR",
  paymentError: null,
};

function renderScreen(overrides: Partial<BillingScreenProps> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <BillingScreen {...props} {...overrides} />
    </QueryClientProvider>,
  );
}

const services = () => within(screen.getByRole("region", { name: "Services" }));

beforeEach(() => {
  vi.mocked(apiFetch).mockResolvedValue(engine());
  vi.mocked(createBillAction).mockResolvedValue({ ok: true, data: saved });
});

describe("BillingScreen", () => {
  it("bills a tapped service, charges it and starts the next bill", async () => {
    renderScreen();
    expect(screen.getByText("Tap a service to add it to the bill.")).toBeTruthy();

    fireEvent.click(services().getByRole("button", { name: /Haircut/ }));
    const charge = await screen.findByRole("button", { name: "Charge ₹1,180" });
    expect(apiFetch).toHaveBeenCalledWith(
      "/api/v1/tax/calculate",
      expect.objectContaining({
        method: "POST",
        headers: { "x-tenant-id": "t-1" },
        json: {
          branchId: MAIN,
          placeOfSupply: null,
          lines: [
            { unitPrice: 1000, qty: 1, discount: 0, taxRateId: "r-18", priceIncludesTax: null },
          ],
        },
      }),
    );
    expect(screen.getByText("CGST")).toBeTruthy();

    fireEvent.click(charge);
    expect(await screen.findByText("INV/26-27/0007")).toBeTruthy();
    expect(createBillAction).toHaveBeenCalledWith({
      invoice: expect.objectContaining({
        branchId: MAIN,
        idempotencyKey: expect.stringMatching(/^pos-/),
        lines: [{ serviceId: HAIRCUT, qty: 1, staffId: null }],
      }),
      payments: [{ method: "cash", amount: "", reference: "" }],
    });
    expect(screen.getByRole("link", { name: /View PDF/ }).getAttribute("href")).toBe(
      "/api/v1/invoices/inv-1/pdf",
    );

    fireEvent.click(screen.getByRole("button", { name: "New bill" }));
    expect(screen.getByText("Tap a service to add it to the bill.")).toBeTruthy();
  });

  it("bills a package, with who did each of its services", async () => {
    const line = engine().lines[0];
    vi.mocked(apiFetch).mockResolvedValue(
      engine({
        lines: [
          { ...line, total: 900 },
          { ...line, index: 1, total: 900 },
        ],
        grandTotal: 1800,
      }),
    );
    renderScreen({
      packages: [
        {
          id: "p-1",
          name: "Duo",
          price: 1800,
          priceIncludesTax: true,
          items: [{ serviceId: HAIRCUT, qty: 2 }],
        },
      ],
    });
    const tiles = within(screen.getByRole("list", { name: "Packages" }));
    expect(tiles.getByText("2 × Haircut")).toBeTruthy();
    fireEvent.click(tiles.getByRole("button", { name: /Duo/ }));

    const bill = within(screen.getByRole("list", { name: "Bill" }));
    expect(bill.queryByRole("textbox", { name: "Duo discount" })).toBeNull();
    fireEvent.change(bill.getByRole("combobox", { name: "Duo, 2: Haircut done by" }), {
      target: { value: "s-1" },
    });
    expect(await bill.findByText("₹1,800")).toBeTruthy();
    expect(vi.mocked(apiFetch).mock.lastCall?.[1]).toMatchObject({
      json: {
        lines: [
          { unitPrice: 900, qty: 1, discount: 0, taxRateId: "r-18", priceIncludesTax: true },
          { unitPrice: 900, qty: 1, discount: 0, taxRateId: "r-18", priceIncludesTax: true },
        ],
      },
    });

    fireEvent.click(await screen.findByRole("button", { name: "Charge ₹1,800" }));
    await screen.findByText("INV/26-27/0007");
    expect(vi.mocked(createBillAction).mock.lastCall?.[0]).toMatchObject({
      invoice: { lines: [{ packageId: "p-1", qty: 1, staffIds: [null, "s-1"] }] },
    });
  });

  describe("memberships", () => {
    const HELD = [
      {
        id: "h-1",
        name: "Glow club",
        kind: "sessions",
        status: "active",
        startsOn: "2026-12-01",
        expiresOn: "2027-12-01",
        credit: null,
        balance: null,
        invoice: null,
        services: [{ serviceId: HAIRCUT, name: "Haircut", sessions: 10, used: 3 }],
        uses: [],
      },
      {
        id: "h-2",
        name: "Gold",
        kind: "value",
        status: "active",
        startsOn: "2026-12-01",
        expiresOn: "2027-12-01",
        credit: 1000,
        balance: 1000,
        invoice: null,
        services: [],
        uses: [],
      },
    ];
    const gold = {
      id: "m-1",
      name: "Gold card",
      price: 5000,
      summary: "₹6,000 to spend, valid 365 days",
      taxRateId: null,
      priceIncludesTax: null,
    };
    const open = async () => {
      vi.mocked(apiFetch).mockImplementation(async (url) => {
        const path = String(url);
        if (path.endsWith("/memberships?usable=true")) return { data: HELD } as never;
        if (path.startsWith("/api/v1/customers?")) {
          return { items: [{ id: "c-1", fullName: "Priya", phone: null, email: null }] } as never;
        }
        return engine() as never;
      });
      renderScreen({ memberships: [gold], can: { ...props.can, useMemberships: true } });
    };
    const choosePriya = async () => {
      fireEvent.change(screen.getByRole("searchbox", { name: "Find a customer" }), {
        target: { value: "Priya" },
      });
      fireEvent.click(await screen.findByRole("button", { name: "Priya" }));
      return within(await screen.findByRole("region", { name: "Customer's memberships" }));
    };

    it("sells one only to a customer", async () => {
      await open();
      fireEvent.click(services().getByRole("button", { name: /Gold card/ }));
      expect(await screen.findByText("Choose the customer who is buying it.")).toBeTruthy();
      expect(
        (await screen.findByRole<HTMLButtonElement>("button", { name: /^Charge/ })).disabled,
      ).toBe(true);
      await choosePriya();
      fireEvent.click(await screen.findByRole("button", { name: "Charge ₹1,180" }));
      await screen.findByText("INV/26-27/0007");
      expect(vi.mocked(createBillAction).mock.lastCall?.[0]).toMatchObject({
        invoice: { customerId: "c-1", lines: [{ membershipId: "m-1" }] },
      });
    });

    it("uses a session, and takes it off the bill with the customer", async () => {
      await open();
      const held = await choosePriya();
      expect(held.getByText("Haircut: 7 of 10 left")).toBeTruthy();
      fireEvent.click(
        held.getByRole("button", { name: "Use a session of Haircut from Glow club" }),
      );
      expect(screen.getByText("Haircut (Glow club)")).toBeTruthy();
      expect(screen.getByText("Paid for already")).toBeTruthy();
      fireEvent.click(await screen.findByRole("button", { name: "Charge ₹1,180" }));
      await screen.findByText("INV/26-27/0007");
      expect(vi.mocked(createBillAction).mock.lastCall?.[0]).toMatchObject({
        invoice: { lines: [{ serviceId: HAIRCUT, customerMembershipId: "h-1", qty: 1 }] },
      });
      fireEvent.click(screen.getByRole("button", { name: /next bill|new bill/i }));
      const again = await choosePriya();
      fireEvent.click(
        again.getByRole("button", { name: "Use a session of Haircut from Glow club" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Remove customer" }));
      expect(screen.queryByText("Haircut (Glow club)")).toBeNull();
    });

    it("pays what a balance covers, and the rest another way", async () => {
      await open();
      fireEvent.click(services().getByRole("button", { name: /Haircut/ }));
      await choosePriya();
      await screen.findByRole("button", { name: "Charge ₹1,180" });
      fireEvent.change(screen.getByLabelText("Payment 1 method"), {
        target: { value: "membership:h-2" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Charge ₹1,180" }));
      await screen.findByText("INV/26-27/0007");
      expect(vi.mocked(createBillAction).mock.lastCall?.[0]).toMatchObject({
        payments: [
          { method: "membership", customerMembershipId: "h-2", amount: "1000.00" },
          { method: "cash", amount: "" },
        ],
      });
    });

    it("doesn't charge more than a balance has", async () => {
      await open();
      fireEvent.click(services().getByRole("button", { name: /Haircut/ }));
      await choosePriya();
      await screen.findByRole("button", { name: "Charge ₹1,180" });
      fireEvent.change(screen.getByLabelText("Payment 1 method"), {
        target: { value: "membership:h-2" },
      });
      fireEvent.change(screen.getByLabelText("Payment 1 amount"), { target: { value: "1100" } });
      expect(screen.getByText("Gold has only ₹1,000 left.")).toBeTruthy();
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Charge ₹1,180" }).disabled,
      ).toBe(true);
    });
  });

  it("saves a pay-later bill without payments", async () => {
    renderScreen();
    fireEvent.click(services().getByRole("button", { name: /Haircut/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Pay later" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save bill" }));
    await screen.findByText("INV/26-27/0007");
    expect(vi.mocked(createBillAction).mock.calls[0][0]).toMatchObject({ payments: [] });
  });

  it("asks for an approval code when the discount is above the limit", async () => {
    vi.mocked(apiFetch).mockResolvedValue(engine({ discountPercent: 20, discountTotal: 200 }));
    renderScreen();
    fireEvent.click(services().getByRole("button", { name: /Haircut/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Bill discount" }), {
      target: { value: "20" },
    });
    const code = await screen.findByLabelText("Manager's approval code");
    expect(screen.getByText(/Discounts above 10% need a manager's approval/)).toBeTruthy();
    fireEvent.change(code, { target: { value: "abcd-efgh" } });
    fireEvent.click(screen.getByRole("button", { name: /Charge/ }));
    await screen.findByText("INV/26-27/0007");
    expect(vi.mocked(createBillAction).mock.calls[0][0]).toMatchObject({
      invoice: { discount: { percent: 20 }, discountApprovalCode: "ABCD-EFGH" },
    });
  });

  it("shows why a bill was refused, and keeps it on screen", async () => {
    vi.mocked(createBillAction).mockResolvedValue({
      ok: false,
      error: {
        code: "FORBIDDEN",
        message: "That approval code is wrong, used or expired.",
        details: { approval: { reason: "invalid_code", percent: 20, limit: 10 } },
        requestId: "r-1",
      },
    });
    renderScreen({ approvalLimit: null });
    fireEvent.click(services().getByRole("button", { name: /Haircut/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Charge ₹1,180" }));
    expect(await screen.findByText("That approval code is wrong, used or expired.")).toBeTruthy();
    expect(screen.getByLabelText("Manager's approval code")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Bill" })).toBeTruthy();
  });
});
