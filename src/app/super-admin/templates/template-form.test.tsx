/**
 * A platform template on the Super Admin page (Task 10.3) in a browser-like
 * DOM. The Server Action is a stand-in; the form is real.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { saveTemplateAction } from "./actions";
import { TemplateForm, type PlatformTemplateRow } from "./template-form";

vi.mock("./actions", () => ({ saveTemplateAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const SMS: PlatformTemplateRow = {
  id: "00000000-0000-0000-0000-000000000001",
  channel: "sms",
  subject: "Appointment reminder",
  body: "Hi {{customer_name}}, see you on {{date}} at {{time}}. {{customer_name}}",
  providerTemplateId: null,
  isActive: true,
  variables: ["business_name", "customer_name", "date", "time"],
};

const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

beforeEach(() => {
  vi.mocked(saveTemplateAction).mockReset();
  vi.mocked(toast.success).mockReset();
});

describe("TemplateForm", () => {
  it("says how to register an SMS text: its variables, in order", () => {
    render(<TemplateForm template={SMS} />);
    expect(screen.getByLabelText("MSG91 template id")).toBeTruthy();
    expect(screen.getByText(/in this order: customer_name, date, time\./)).toBeTruthy();
  });

  it("registers it, with a reason", async () => {
    vi.mocked(saveTemplateAction).mockResolvedValue({ ok: true, data: undefined });
    render(<TemplateForm template={SMS} />);
    fireEvent.change(screen.getByLabelText("MSG91 template id"), { target: { value: "1207xyz" } });
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason for the change"), {
      target: { value: "approved on DLT" },
    });
    fireEvent.click(save());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Template saved"));
    expect(saveTemplateAction).toHaveBeenCalledWith(SMS.id, {
      subject: SMS.subject,
      body: SMS.body,
      providerTemplateId: "1207xyz",
      isActive: true,
      reason: "approved on DLT",
    });
  });

  it("warns that a registered template keeps its old text", () => {
    render(<TemplateForm template={{ ...SMS, providerTemplateId: "1207xyz" }} />);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Hi {{customer_name}}" } });
    expect(screen.getByText(/The registered template has the old text/)).toBeTruthy();
  });

  it("shows why the change was refused", async () => {
    vi.mocked(saveTemplateAction).mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "Check the form.",
        issues: [{ path: "body", message: "A WhatsApp message is at most 1024 characters." }],
        requestId: "r-1",
      },
    });
    render(<TemplateForm template={{ ...SMS, channel: "email" }} />);
    expect(screen.queryByLabelText("MSG91 template id")).toBeNull();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "New subject" } });
    fireEvent.change(screen.getByLabelText("Reason for the change"), {
      target: { value: "clearer" },
    });
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toBe(
      "A WhatsApp message is at most 1024 characters.",
    );
    expect(saveTemplateAction).toHaveBeenCalledWith(
      SMS.id,
      expect.objectContaining({ providerTemplateId: null, subject: "New subject" }),
    );
  });
});
