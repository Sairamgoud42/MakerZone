import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { toWeekHours, toWorkingHours, WorkingHoursFields } from "./working-hours-fields";

describe("toWeekHours", () => {
  it("suggests Monday–Saturday 10–7 when nothing is set", () => {
    const week = toWeekHours({});
    expect(week.mon).toEqual({ open: true, from: "10:00", to: "19:00" });
    expect(week.sun.open).toBe(false);
  });

  it("reads the first shift of each day", () => {
    const week = toWeekHours({ tue: [{ open: "09:00", close: "13:00" }], sun: [] });
    expect(week.tue).toEqual({ open: true, from: "09:00", to: "13:00" });
    expect(week.mon.open).toBe(false);
  });
});

describe("toWorkingHours", () => {
  it("writes one shift per open day and keeps extra shifts", () => {
    const previous = {
      mon: [
        { open: "09:00", close: "13:00" },
        { open: "14:00", close: "18:00" },
      ],
    };
    const week = toWeekHours(previous);
    week.mon.from = "08:30";
    const hours = toWorkingHours(week, previous);
    expect(hours.mon).toEqual([
      { open: "08:30", close: "13:00" },
      { open: "14:00", close: "18:00" },
    ]);
    expect(hours.sun).toEqual([]);
  });
});

describe("WorkingHoursFields", () => {
  it("shows closed days and reports changes", () => {
    const onChange = vi.fn();
    render(<WorkingHoursFields value={toWeekHours({})} onChange={onChange} />);
    expect(screen.getByText("Closed")).toBeTruthy(); // Sunday

    fireEvent.click(screen.getByRole("checkbox", { name: "Sunday" }));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ sun: { open: true, from: "10:00", to: "19:00" } }),
    );

    fireEvent.change(screen.getByLabelText("Monday opens"), { target: { value: "09:00" } });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ mon: { open: true, from: "09:00", to: "19:00" } }),
    );
  });
});
