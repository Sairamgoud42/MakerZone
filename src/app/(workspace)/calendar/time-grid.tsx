"use client";

import { useRef, useState, type DragEvent, type MouseEvent } from "react";

import { cn } from "@/lib/utils";
import {
  APPOINTMENT_STATUS_LABEL,
  layoutLanes,
  minutesLabel,
  snapMinutes,
  type Appointment,
  type AppointmentStatus,
  type LocalTime,
  type Span,
} from "@/modules/appointments";

/** Height of a minute on screen. */
export const PX_PER_MIN = 1.2;

export interface GridColumn {
  key: string;
  label: string;
  sublabel?: string;
  /** The local day the column shows. */
  date: string;
  /** Day view: whose column it is; week view: null. */
  staffId: string | null;
  /** Working hours, in minutes of the day; the rest is shaded. */
  open: Span[];
}

export interface GridBlock extends Span {
  key: string;
  columnKey: string;
  appointment: Appointment;
  /** Day view: the service shown; week view: null (the whole appointment). */
  lineId: string | null;
  title: string;
  detail: string;
  colour: string | null;
  movable: boolean;
}

const TONE: Record<AppointmentStatus, string> = {
  booked: "bg-primary/10",
  confirmed: "bg-primary/20",
  checked_in: "bg-amber-100 dark:bg-amber-900/40",
  in_progress: "bg-amber-100 dark:bg-amber-900/40",
  completed: "bg-muted",
  cancelled: "bg-muted text-muted-foreground line-through opacity-70",
  no_show: "bg-muted text-muted-foreground line-through opacity-70",
};

interface Props {
  columns: GridColumn[];
  blocks: GridBlock[];
  /** The minutes of the day shown. */
  range: Span;
  step: number;
  now: LocalTime | null;
  /** A click on free space (to book there). */
  onPick?: (column: GridColumn, minutes: number) => void;
  onOpen: (block: GridBlock) => void;
  /** A block dropped somewhere: the new start of what it shows. */
  onMove?: (block: GridBlock, column: GridColumn, start: number) => void;
}

/**
 * Columns of a day's time, top to bottom, with blocks placed side by side
 * where they overlap. Blocks are buttons (open them; drag the movable ones).
 */
export function TimeGrid({ columns, blocks, range, step, now, onPick, onOpen, onMove }: Props) {
  const drag = useRef<{ block: GridBlock; grab: number } | null>(null);
  const [preview, setPreview] = useState<{ columnKey: string; start: number; length: number }>();

  const y = (minutes: number) => (minutes - range.start) * PX_PER_MIN;
  const height = y(range.end);
  const hours: number[] = [];
  for (let m = Math.ceil(range.start / 60) * 60; m < range.end; m += 60) hours.push(m);
  const pointer = (e: MouseEvent<HTMLElement>) =>
    range.start + (e.clientY - e.currentTarget.getBoundingClientRect().top) / PX_PER_MIN;

  const byColumn = new Map<string, GridBlock[]>();
  for (const b of blocks) byColumn.set(b.columnKey, [...(byColumn.get(b.columnKey) ?? []), b]);

  /** Where a dragged block would start, snapped, kept within the day. */
  const target = (e: DragEvent<HTMLElement>, grab: number) =>
    Math.min(snapMinutes(pointer(e) - grab + step / 2, step), 24 * 60 - step);

  const over = (e: DragEvent<HTMLDivElement>, column: GridColumn) => {
    const d = drag.current;
    if (!d || !onMove) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const start = target(e, d.grab);
    if (preview?.columnKey !== column.key || preview.start !== start) {
      setPreview({ columnKey: column.key, start, length: d.block.end - d.block.start });
    }
  };
  const drop = (e: DragEvent<HTMLDivElement>, column: GridColumn) => {
    const d = drag.current;
    if (!d || !onMove) return;
    e.preventDefault();
    drag.current = null;
    setPreview(undefined);
    onMove(d.block, column, target(e, d.grab));
  };

  return (
    <div className="max-h-[calc(100vh-13rem)] overflow-auto rounded-lg border">
      <div
        role="region"
        aria-label="Appointments"
        className="grid min-w-fit"
        style={{ gridTemplateColumns: `3.5rem repeat(${columns.length}, minmax(8.5rem, 1fr))` }}
      >
        <div className="sticky top-0 left-0 z-30 border-b bg-background" />
        {columns.map((c) => (
          <div
            key={c.key}
            className="sticky top-0 z-20 truncate border-b border-l bg-background px-2 py-1.5 text-sm font-medium"
          >
            {c.label}
            {c.sublabel && (
              <span className="block text-xs font-normal text-muted-foreground">{c.sublabel}</span>
            )}
          </div>
        ))}

        <div aria-hidden className="sticky left-0 z-10 bg-background" style={{ height }}>
          {hours.map((m) => (
            <span
              key={m}
              className="absolute right-2 text-xs text-muted-foreground tabular-nums"
              style={{ top: y(m) + 2 }}
            >
              {minutesLabel(m)}
            </span>
          ))}
        </div>

        {columns.map((column) => (
          <div
            key={column.key}
            role="group"
            aria-label={column.sublabel ? `${column.label}, ${column.sublabel}` : column.label}
            className={cn("relative border-l bg-muted/50", onPick && "cursor-cell")}
            style={{ height }}
            onClick={onPick ? (e) => onPick(column, snapMinutes(pointer(e), step)) : undefined}
            onDragOver={(e) => over(e, column)}
            onDrop={(e) => drop(e, column)}
          >
            {column.open.map((s) => (
              <div
                key={`${s.start}-${s.end}`}
                aria-hidden
                className="absolute inset-x-0 bg-background"
                style={{
                  top: y(Math.max(s.start, range.start)),
                  height:
                    (Math.min(s.end, range.end) - Math.max(s.start, range.start)) * PX_PER_MIN,
                }}
              />
            ))}
            {hours.map((m) => (
              <div
                key={m}
                aria-hidden
                className="pointer-events-none absolute inset-x-0 border-t border-border/70"
                style={{ top: y(m) }}
              />
            ))}
            {now?.date === column.date && now.minutes >= range.start && now.minutes < range.end && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-red-500"
                style={{ top: y(now.minutes) }}
              />
            )}
            {preview?.columnKey === column.key && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-1 z-30 rounded-md border-2 border-dashed border-primary bg-primary/5 px-1 text-xs font-medium tabular-nums"
                style={{ top: y(preview.start), height: preview.length * PX_PER_MIN }}
              >
                {minutesLabel(preview.start)}
              </div>
            )}
            {layoutLanes(byColumn.get(column.key) ?? []).map(({ item, lane, lanes }) => {
              const status = item.appointment.status;
              const online = item.appointment.source === "online";
              const draggable = item.movable && Boolean(onMove);
              return (
                <button
                  key={item.key}
                  type="button"
                  draggable={draggable}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(item);
                  }}
                  onDragStart={(e) => {
                    const top = e.currentTarget.getBoundingClientRect().top;
                    drag.current = { block: item, grab: (e.clientY - top) / PX_PER_MIN };
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", item.appointment.id);
                  }}
                  onDragEnd={() => {
                    drag.current = null;
                    setPreview(undefined);
                  }}
                  aria-label={`${minutesLabel(item.start)} to ${minutesLabel(item.end)}, ${item.title}, ${item.detail}, ${APPOINTMENT_STATUS_LABEL[status]}${online ? ", booked online" : ""}`}
                  className={cn(
                    "absolute z-10 flex flex-col overflow-hidden rounded-md border border-l-4 px-1.5 py-0.5 text-left text-xs leading-tight shadow-xs outline-none hover:z-20 focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-ring",
                    TONE[status],
                    draggable && "cursor-grab active:cursor-grabbing",
                  )}
                  style={{
                    top: y(Math.max(item.start, range.start)),
                    height: Math.max(
                      (Math.min(item.end, range.end) - Math.max(item.start, range.start)) *
                        PX_PER_MIN,
                      18,
                    ),
                    left: `calc(${(lane / lanes) * 100}% + 2px)`,
                    width: `calc(${100 / lanes}% - 4px)`,
                    borderLeftColor: item.colour ?? "var(--primary)",
                  }}
                >
                  <span className="truncate font-medium">
                    <span className="tabular-nums">{minutesLabel(item.start)}</span> {item.title}
                    {online && (
                      <span className="ml-1 rounded-sm bg-background/70 px-1 text-[10px] font-normal tracking-wide uppercase">
                        Online
                      </span>
                    )}
                  </span>
                  <span className="truncate text-muted-foreground">{item.detail}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
