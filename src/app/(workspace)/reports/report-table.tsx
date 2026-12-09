/**
 * A report's table (Task 8.3): a heading, a header row, one row per item with
 * the first cell naming it, and an optional total. Numbers line up on the
 * right; the same figures download as Excel or CSV.
 */
import type { ReactNode } from "react";

export interface ReportColumn {
  label: string;
  numeric?: boolean;
}

export interface ReportRow {
  key: string;
  cells: ReactNode[];
}

const cell = (numeric: boolean | undefined) =>
  `px-4 py-2 ${numeric ? "text-right tabular-nums whitespace-nowrap" : ""}`;

export function ReportTable({
  id,
  title,
  note,
  columns,
  rows,
  total,
  empty,
}: {
  id: string;
  title: string;
  note?: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  /** The total row's cells, the first being its label. */
  total?: ReactNode[];
  /** Said instead of the table when there are no rows. */
  empty: string;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div>
        <h2 id={id} className="font-heading text-lg font-semibold">
          {title}
        </h2>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table aria-labelledby={id} className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                {columns.map((c) => (
                  <th key={c.label} scope="col" className={`${cell(c.numeric)} font-medium`}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-t hover:bg-muted/30">
                  {row.cells.map((value, i) =>
                    i === 0 ? (
                      <th key={i} scope="row" className={`${cell(false)} font-normal`}>
                        {value}
                      </th>
                    ) : (
                      <td key={i} className={cell(columns[i]?.numeric)}>
                        {value}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
            {total && (
              <tfoot className="border-t-2 font-medium">
                <tr>
                  {total.map((value, i) =>
                    i === 0 ? (
                      <th key={i} scope="row" className={cell(false)}>
                        {value}
                      </th>
                    ) : (
                      <td key={i} className={cell(columns[i]?.numeric)}>
                        {value}
                      </td>
                    ),
                  )}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </section>
  );
}
