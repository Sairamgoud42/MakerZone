"use client";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { WEEKDAYS, type Weekday, type WorkingHours } from "@/modules/tenants";

/** One shift a day: the form's view of WorkingHours (which allows up to 4). */
export interface DayHours {
  open: boolean;
  from: string;
  to: string;
}
export type WeekHours = Record<Weekday, DayHours>;

export const DAY_LABEL: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** Stored hours → the form. Nothing set yet: Monday–Saturday, 10:00–19:00. */
export function toWeekHours(hours: WorkingHours): WeekHours {
  const configured = Object.keys(hours).length > 0;
  return Object.fromEntries(
    WEEKDAYS.map((day) => {
      const first = hours[day]?.[0];
      return [
        day,
        configured
          ? { open: Boolean(first), from: first?.open ?? "10:00", to: first?.close ?? "19:00" }
          : { open: day !== "sun", from: "10:00", to: "19:00" },
      ];
    }),
  ) as WeekHours;
}

/** The form → stored hours. Days with more than one shift keep their extra shifts. */
export function toWorkingHours(week: WeekHours, previous: WorkingHours = {}): WorkingHours {
  return Object.fromEntries(
    WEEKDAYS.map((day) => [
      day,
      week[day].open
        ? [{ open: week[day].from, close: week[day].to }, ...(previous[day]?.slice(1) ?? [])]
        : [],
    ]),
  );
}

/** Opening hours editor; use with react-hook-form's Controller. */
export function WorkingHoursFields({
  value,
  onChange,
  disabled,
  error,
}: {
  value: WeekHours;
  onChange: (value: WeekHours) => void;
  disabled?: boolean;
  error?: string;
}) {
  const set = (day: Weekday, patch: Partial<DayHours>) =>
    onChange({ ...value, [day]: { ...value[day], ...patch } });

  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-2 text-sm font-medium">Opening hours</legend>
      {WEEKDAYS.map((day) => (
        <div key={day} className="flex flex-wrap items-center gap-3">
          <label
            className={cn(
              "flex w-32 items-center gap-2 text-sm",
              value[day].open && "max-sm:w-full",
            )}
          >
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={value[day].open}
              onChange={(event) => set(day, { open: event.target.checked })}
            />
            {DAY_LABEL[day]}
          </label>
          {value[day].open ? (
            <>
              <Input
                type="time"
                aria-label={`${DAY_LABEL[day]} opens`}
                className="w-32"
                value={value[day].from}
                onChange={(event) => set(day, { from: event.target.value })}
              />
              <span className="text-sm text-muted-foreground">to</span>
              <Input
                type="time"
                aria-label={`${DAY_LABEL[day]} closes`}
                className="w-32"
                value={value[day].to}
                onChange={(event) => set(day, { to: event.target.value })}
              />
            </>
          ) : (
            <span className="text-sm text-muted-foreground">Closed</span>
          )}
        </div>
      ))}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}
