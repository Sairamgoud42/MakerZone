/**
 * Birthday, anniversary and re-visit settings and the dates coming up (Task
 * 11.10) in a browser-like DOM; the server action is mocked.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { saveCustomerReminderSettingsAction } from "./actions";
import { ReminderSettingsForm } from "./reminder-settings-form";
import { UpcomingDates } from "./upcoming-dates";

vi.mock("./actions", () => ({ saveCustomerReminderSettingsAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const OFF = {
  birthday: false,
  anniversary: false,
  revisit: false,
  revisitAfterDays: 45,
  sendHour: 10,
};

beforeEach(() => {
  vi.mocked(saveCustomerReminderSettingsAction).mockReset();
  vi.mocked(toast.success).mockReset();
});

describe("ReminderSettingsForm", () => {
  it("turns greetings and reminders on, with the days and the hour", async () => {
    vi.mocked(saveCustomerReminderSettingsAction).mockResolvedValueOnce({
      ok: true,
      data: undefined,
    });
    render(<ReminderSettingsForm initial={OFF} />);
    const days = screen.getByLabelText("Days after the last visit") as HTMLInputElement;
    expect(days.disabled).toBe(true);

    fireEvent.click(screen.getByLabelText("Wish customers a happy birthday"));
    fireEvent.click(screen.getByLabelText("Remind customers who haven't been back"));
    expect(days.disabled).toBe(false);
    fireEvent.change(days, { target: { value: "60" } });
    fireEvent.change(screen.getByLabelText("Send from"), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Customer messages saved."));
    expect(saveCustomerReminderSettingsAction).toHaveBeenCalledWith({
      birthday: true,
      anniversary: false,
      revisit: true,
      revisitAfterDays: 60,
      sendHour: 9,
    });
  });

  it("shows what was refused next to the field", async () => {
    vi.mocked(saveCustomerReminderSettingsAction).mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "Check the settings.",
        requestId: "req-1",
        issues: [{ path: "revisitAfterDays", message: "Choose 7 to 365 days." }],
      },
    });
    render(<ReminderSettingsForm initial={{ ...OFF, revisit: true }} />);
    fireEvent.change(screen.getByLabelText("Days after the last visit"), {
      target: { value: "3" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Choose 7 to 365 days.")).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("UpcomingDates", () => {
  it("lists who has a birthday or anniversary, and who gets no greeting", () => {
    render(
      <UpcomingDates
        today="2027-01-01"
        items={[
          {
            customerId: "c1",
            fullName: "Priya",
            kind: "birthday",
            on: "2027-01-01",
            years: 30,
            marketingConsent: true,
          },
          {
            customerId: "c2",
            fullName: "Ravi",
            kind: "anniversary",
            on: "2027-01-03",
            years: null,
            marketingConsent: false,
          },
        ]}
      />,
    );
    const items = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(items[0]).toBe("TodayPriyaTurns 30");
    expect(items[1]).toMatch(/^Sun, 3 Jan.*RaviAnniversaryNo marketing consent: no greeting$/);
    expect(screen.getByRole("link", { name: "Priya" }).getAttribute("href")).toBe("/customers/c1");
  });

  it("says when there is nothing coming up", () => {
    render(<UpcomingDates today="2027-01-01" items={[]} />);
    expect(screen.getByText("No birthdays or anniversaries in the next 7 days.")).toBeTruthy();
  });
});
