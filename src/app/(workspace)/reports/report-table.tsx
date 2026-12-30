/**
 * A report's table (Task 8.3): a heading, a header row, one row per item with
 * the first cell naming it, and an optional total. Numbers line up on the
 * right; the same figures download as Excel or CSV.
 */
import type { ReactNode } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface ReportColumn {
  label: string;
  numeric?: boolean;
}

export interface ReportRow {
  key: string;
  cells: ReactNode[];
}

const numeric = (is: boolean | undefined) =>
  is ? "text-right tabular-nums whitespace-nowrap" : undefined;

/** A row's cells; the first is its header. */
function Cells({ values, columns }: { values: ReactNode[]; columns: ReportColumn[] }) {
  return values.map((value, i) =>
    i === 0 ? (
      <th key={i} scope="row" className="px-4 py-2.5 text-left [font-weight:inherit]">
        {value}
      </th>
    ) : (
      <TableCell key={i} className={numeric(columns[i]?.numeric)}>
        {value}
      </TableCell>
    ),
  );
}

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
        <EmptyState>{empty}</EmptyState>
      ) : (
        <Table aria-labelledby={id}>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead key={c.label} scope="col" className={numeric(c.numeric)}>
                  {c.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key}>
                <Cells values={row.cells} columns={columns} />
              </TableRow>
            ))}
          </TableBody>
          {total && (
            <TableFooter>
              <TableRow>
                <Cells values={total} columns={columns} />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      )}
    </section>
  );
}
