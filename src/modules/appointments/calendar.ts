/**
 * Calendar arithmetic (Task 7.7). Client-safe. The calendar shows a branch's
 * wall-clock time whatever the browser's time zone, so local dates and times
 * are converted with the branch's IANA zone, daylight saving included.
 */

/** A local date "2027-01-04" plus the day's minutes (0–1439) in a time zone. */
export interface LocalTime {
  date: string;
  minutes: number;
}

const partsFormat = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = partsFormat.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsFormat.set(timeZone, f);
  }
  return f;
}

function parts(instant: number, timeZone: string) {
  const p: Record<string, number> = {};
  for (const { type, value } of formatter(timeZone).formatToParts(new Date(instant))) {
    if (type !== "literal") p[type] = Number(value);
  }
  return p as {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
  };
}

/** Minutes the zone is ahead of UTC at an instant (+330 for Asia/Kolkata). */
export function zoneOffsetMinutes(instant: number, timeZone: string): number {
  const p = parts(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(instant / 1000) * 1000) / 60_000);
}

/** The wall-clock date and minutes of an instant in a time zone. */
export function toLocal(instant: string | number | Date, timeZone: string): LocalTime {
  const ms = new Date(instant).getTime();
  const p = parts(ms, timeZone);
  return {
    date: `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`,
    minutes: p.hour * 60 + p.minute,
  };
}

/**
 * The instant of a wall-clock time in a time zone. A time skipped when clocks
 * go forward moves on by the gap (02:30 → 03:30); a repeated one is the first.
 */
export function fromLocal(date: string, minutes: number, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d) + minutes * 60_000;
  // Try the offsets just before and after; keep the earliest that round-trips.
  const before = wall - zoneOffsetMinutes(wall - 12 * 3_600_000, timeZone) * 60_000;
  const after = wall - zoneOffsetMinutes(wall + 12 * 3_600_000, timeZone) * 60_000;
  const candidates = [before, after].sort((a, b) => a - b);
  for (const c of candidates) {
    const back = toLocal(c, timeZone);
    if (back.date === date && back.minutes === minutes) return new Date(c);
  }
  // Skipped: the earlier offset lands past the gap.
  return new Date(Math.max(...candidates));
}

/** "2027-01-04" plus n days. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday, as staff schedules count them. */
export function dayOfWeek(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** The Monday of the week a date is in. */
export const startOfWeek = (date: string): string => addDays(date, -((dayOfWeek(date) + 6) % 7));

/** Monday to Sunday of the week a date is in. */
export const weekDates = (date: string): string[] =>
  Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(date), i));

/** "09:05" from minutes since midnight. */
export const minutesLabel = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** "09:05" → 545. */
export const labelMinutes = (time: string): number => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

/** Down to a multiple of step minutes. */
export const snapMinutes = (minutes: number, step: number): number =>
  Math.max(0, Math.floor(minutes / step) * step);

/** Something placed on a day: its start and end in minutes of that day. */
export interface Span {
  start: number;
  end: number;
}

/**
 * Side-by-side lanes for overlapping spans (in their order): each gets a lane
 * and the lane count of its cluster of overlaps, so its width is 1/lanes.
 */
export function layoutLanes<T extends Span>(
  spans: readonly T[],
): { item: T; lane: number; lanes: number }[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  const out: { item: T; lane: number; lanes: number }[] = [];
  let cluster: { item: T; lane: number; lanes: number }[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -Infinity;
  const close = () => {
    for (const placed of cluster) placed.lanes = laneEnds.length;
    out.push(...cluster);
    cluster = [];
    laneEnds = [];
  };
  for (const item of sorted) {
    if (item.start >= clusterEnd) close();
    let lane = laneEnds.findIndex((end) => end <= item.start);
    if (lane === -1) lane = laneEnds.push(item.end) - 1;
    else laneEnds[lane] = item.end;
    cluster.push({ item, lane, lanes: 0 });
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  close();
  return out;
}

/**
 * The part of [startAt, endAt) on a local day, in minutes of that day; null
 * when none of it falls on the day.
 */
export function spanOnDay(
  startAt: string,
  endAt: string,
  date: string,
  timeZone: string,
): Span | null {
  const s = toLocal(startAt, timeZone);
  const e = toLocal(endAt, timeZone);
  const start = s.date < date ? 0 : s.date === date ? s.minutes : null;
  const end = e.date > date ? 24 * 60 : e.date === date ? e.minutes : null;
  return start !== null && end !== null && end > start ? { start, end } : null;
}

/** Overlapping or touching spans joined, by start. */
export function mergeSpans(spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ start: s.start, end: s.end });
  }
  return out;
}

/** The parts of an appointment the calendar moves. */
interface Movable {
  startAt: string;
  endAt: string;
  primaryStaffId: string;
  lines: {
    id: string;
    position: number;
    staffId: string;
    startAt: string;
    endAt: string;
    blockedStart: string;
    blockedEnd: string;
  }[];
}

/**
 * How a move will look (shown until the database answers): every service
 * shifts with the start, one may go to another staff member.
 */
export function previewMove<T extends Movable>(
  appointment: T,
  startAt: string,
  change?: { lineId: string; staffId: string },
): T {
  const delta = Date.parse(startAt) - Date.parse(appointment.startAt);
  const shift = (instant: string) => new Date(Date.parse(instant) + delta).toISOString();
  const lines = appointment.lines.map((l) => ({
    ...l,
    staffId: change?.lineId === l.id ? change.staffId : l.staffId,
    startAt: shift(l.startAt),
    endAt: shift(l.endAt),
    blockedStart: shift(l.blockedStart),
    blockedEnd: shift(l.blockedEnd),
  }));
  const first = [...lines].sort((a, b) => a.position - b.position)[0];
  return {
    ...appointment,
    startAt: shift(appointment.startAt),
    endAt: shift(appointment.endAt),
    primaryStaffId: first?.staffId ?? appointment.primaryStaffId,
    lines,
  };
}

/** "Mon 4 Jan" for a column heading. */
export function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}
