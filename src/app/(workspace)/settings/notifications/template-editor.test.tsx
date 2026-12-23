/**
 * The business's own email texts (Task 10.3) in a browser-like DOM. The API
 * is a stand-in; the component is real.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiFetch } from "@/lib/query";

import { TemplateEditor, type TemplateRow } from "./template-editor";

vi.mock("@/lib/query", async (original) => ({
  ...(await original<typeof import("@/lib/query")>()),
  apiFetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetchMock = vi.mocked(apiFetch);

const REMINDER: TemplateRow = {
  eventKey: "appointment.reminder",
  channel: "email",
  locale: "en",
  label: "Appointment reminder",
  description: "Sent before each appointment.",
  variables: ["business_name", "customer_name", "date"],
  default: { subject: "Your appointment on {{date}}", body: "Hi {{customer_name}}" },
  custom: null,
};
const CUSTOM = {
  ...REMINDER,
  custom: {
    subject: "See you {{date}}",
    body: "Dear {{customer_name}}",
    updatedAt: "2026-12-23T10:00:00Z",
  },
};

const withQueries = (ui: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const subject = () => screen.getByLabelText("Subject") as HTMLInputElement;
const body = () => screen.getByLabelText("Message") as HTMLTextAreaElement;
const saveButton = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
const preview = () => screen.getByRole("group", { name: "Preview" });

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(toast.success).mockReset();
});

describe("TemplateEditor", () => {
  it("starts from the default text and previews it with sample details", () => {
    withQueries(<TemplateEditor tenantId="t-1" businessName="Glow" initial={[REMINDER]} canEdit />);
    expect(subject().value).toBe("Your appointment on {{date}}");
    expect(screen.getByText("Default text")).toBeTruthy();
    expect(preview().textContent).toContain("Your appointment on Monday, 7 January 2030");
    expect(preview().textContent).toContain("Hi Priya Sharma");
    expect(saveButton().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Use the default text" })).toBeNull();
  });

  it("won't save a variable the message doesn't have", () => {
    withQueries(<TemplateEditor tenantId="t-1" businessName="Glow" initial={[REMINDER]} canEdit />);
    fireEvent.change(body(), { target: { value: "Your code: {{discount_code}}" } });
    expect(screen.getByRole("alert").textContent).toBe(
      "{{discount_code}} isn't available in this message.",
    );
    expect(saveButton().disabled).toBe(true);
  });

  it("saves the business's text, then goes back to the default", async () => {
    fetchMock.mockResolvedValueOnce({ data: CUSTOM }).mockResolvedValueOnce({ data: REMINDER });
    withQueries(<TemplateEditor tenantId="t-1" businessName="Glow" initial={[REMINDER]} canEdit />);

    fireEvent.change(subject(), { target: { value: "See you {{date}}" } });
    fireEvent.change(body(), { target: { value: "Dear {{customer_name}}" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(screen.getByText("Your text")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/notification-templates/appointment.reminder/email",
      {
        method: "PUT",
        headers: { "x-tenant-id": "t-1" },
        json: { locale: "en", subject: "See you {{date}}", body: "Dear {{customer_name}}" },
      },
    );
    expect(toast.success).toHaveBeenCalledWith(
      "Appointment reminder: your text is used from now on.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Use the default text" }));
    await waitFor(() => expect(subject().value).toBe("Your appointment on {{date}}"));
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/v1/notification-templates/appointment.reminder/email?locale=en",
      { method: "DELETE", headers: { "x-tenant-id": "t-1" } },
    );
    expect(screen.getByText("Default text")).toBeTruthy();
  });

  it("shows the database's reason next to its field", async () => {
    fetchMock.mockRejectedValue(
      new ApiError(422, {
        code: "VALIDATION_FAILED",
        message: "Keep the subject on one line.",
        details: { issues: [{ path: "subject", message: "Keep the subject on one line." }] },
      }),
    );
    withQueries(<TemplateEditor tenantId="t-1" businessName="Glow" initial={[CUSTOM]} canEdit />);
    fireEvent.change(subject(), { target: { value: "Changed" } });
    fireEvent.click(saveButton());
    expect(await screen.findByText("Keep the subject on one line.")).toBeTruthy();
    expect(subject().getAttribute("aria-invalid")).toBe("true");
  });

  it("is read-only without the permission", () => {
    withQueries(
      <TemplateEditor tenantId="t-1" businessName="Glow" initial={[CUSTOM]} canEdit={false} />,
    );
    expect(subject().disabled).toBe(true);
    expect(body().disabled).toBe(true);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
