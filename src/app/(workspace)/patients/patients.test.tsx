import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/query";
import type { Patient, Visit } from "@/modules/clinic";

import { ConsultationTypeList } from "../services/consultation-types/consultation-type-list";
import { setConsultationTypeAction } from "../services/consultation-types/actions";
import { VisitHistory } from "./[id]/visit-history";
import { registerPatientAction, updatePatientAction } from "./actions";
import { PatientForm } from "./patient-form";

vi.mock("./actions", () => ({ registerPatientAction: vi.fn(), updatePatientAction: vi.fn() }));
vi.mock("../services/consultation-types/actions", () => ({ setConsultationTypeAction: vi.fn() }));
vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ok = { ok: true, data: undefined } as const;
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(registerPatientAction).mockResolvedValue(ok);
  vi.mocked(updatePatientAction).mockResolvedValue(ok);
  vi.mocked(setConsultationTypeAction).mockResolvedValue(ok);
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("PatientForm", () => {
  it("registers someone new, and offers the customer who has the phone", async () => {
    vi.mocked(registerPatientAction).mockResolvedValue({
      ok: false,
      error: {
        code: "CONFLICT",
        message: "Meera I already has this phone number.",
        issues: [{ path: "customer.phone", message: "Meera I already has this phone number." }],
        details: { duplicate: { id: "c-9", name: "Meera I" } },
        requestId: "r",
      },
    });
    render(<PatientForm target={{ kind: "new" }} />);
    type("Name", "Meera");
    type("Phone (optional)", "9812345678");
    type("Blood group (optional)", "O+");
    fireEvent.click(screen.getByRole("button", { name: "Register patient" }));
    const link = await screen.findByRole("link", { name: "Register Meera I" });
    expect(link.getAttribute("href")).toBe("/patients/new?customer=c-9");
    expect(screen.getByText("Meera I already has this phone number.")).toBeTruthy();
    expect(registerPatientAction).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: { fullName: "Meera", phone: "9812345678", gender: "", dob: "" },
        bloodGroup: "O+",
      }),
    );
  });

  it("registers a customer without asking who they are", async () => {
    render(<PatientForm target={{ kind: "customer", id: "c-1" }} />);
    expect(screen.queryByLabelText("Name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Register patient" }));
    await waitFor(() =>
      expect(registerPatientAction).toHaveBeenCalledWith(
        expect.objectContaining({ customerId: "c-1", patientNumber: "" }),
      ),
    );
  });

  it("changes a patient's details", async () => {
    const patient = {
      customerId: "c-1",
      patientNumber: "P-00001",
      bloodGroup: "A+",
    } as Patient;
    render(<PatientForm target={{ kind: "patient", patient }} />);
    type("Relation", "Mother");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(updatePatientAction).toHaveBeenCalledWith(
        "c-1",
        expect.objectContaining({
          patientNumber: "P-00001",
          bloodGroup: "A+",
          emergencyContactRelation: "Mother",
        }),
      ),
    );
  });
});

describe("VisitHistory", () => {
  const visit = (over: object) =>
    ({
      kind: "appointment",
      id: "a-1",
      at: "2026-12-01T05:00:00Z",
      status: "completed",
      upcoming: false,
      branchName: "Main",
      services: [{ name: "Consultation", staffName: "Dr Rao", consultation: "new" }],
      bill: null,
      seesBills: true,
      ...over,
    }) as Visit;
  const show = (data: Visit[], next: { before: string; beforeId: string } | null = null) =>
    render(
      <VisitHistory
        tenantId="t-1"
        patientId="c-1"
        initial={{ data, next }}
        currency="INR"
        timeZone="Asia/Kolkata"
      />,
    );

  it("says what was done and what wasn't billed", () => {
    show([visit({})]);
    expect(screen.getByText("New visit")).toBeTruthy();
    expect(screen.getByText("Not billed")).toBeTruthy();
  });

  it("doesn't call it unbilled when bills can't be seen, or it hasn't happened", () => {
    show([visit({ seesBills: false }), visit({ id: "a-2", status: "booked", upcoming: true })]);
    expect(screen.queryByText("Not billed")).toBeNull();
  });

  it("loads earlier visits", async () => {
    const bill = {
      id: "i-1",
      invoiceNumber: "INV/1",
      status: "paid",
      grandTotal: 600,
      amountPaid: 600,
    };
    vi.mocked(apiFetch).mockResolvedValue({
      data: [visit({ kind: "bill", id: "i-1", bill })],
      next: null,
    });
    show([visit({})], { before: "2026-12-01T05:00:00Z", beforeId: "a-1" });
    fireEvent.click(screen.getByRole("button", { name: "Show earlier" }));
    const link = await screen.findByRole("link", { name: "Invoice INV/1" });
    expect(link.getAttribute("href")).toBe("/invoices/i-1");
    expect(screen.queryByRole("button", { name: "Show earlier" })).toBeNull();
  });
});

describe("ConsultationTypeList", () => {
  const services = [{ id: "s-1", name: "Review", durationMin: 10, price: 300, kind: null }];

  it("saves the kind chosen, and says why it was refused", async () => {
    vi.mocked(setConsultationTypeAction).mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Not allowed.", requestId: "r" },
    });
    render(<ConsultationTypeList services={services} currency="INR" canManage />);
    type("Kind of consultation: Review", "follow_up");
    expect((await screen.findByRole("alert")).textContent).toBe("Not allowed.");
    expect(setConsultationTypeAction).toHaveBeenCalledWith("s-1", "follow_up");
  });

  it("only shows it to those who can't change it", () => {
    render(<ConsultationTypeList services={services} currency="INR" canManage={false} />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Not a consultation")).toBeTruthy();
  });
});
