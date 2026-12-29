import { Plus, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Pagination } from "@/components/shared/pagination";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState } from "@/components/shared/empty-state";
import { TableSkeleton } from "@/components/shared/loading-state";
import { PageContainer } from "@/components/shared/page-container";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { getBusinessTimeZone } from "@/modules/appointments/server";
import { describeAge, listPatientsQuerySchema } from "@/modules/clinic";
import { searchPatients } from "@/modules/clinic/server";
import { GENDER_LABELS, formatPhone } from "@/modules/customers";
import { todayIn } from "@/modules/reporting";

import { requireWorkspacePage } from "../_lib/require-workspace";

export const metadata: Metadata = { title: "Patients" };

function pageHref(q: string | undefined, page: number) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/patients?${query}` : "/patients";
}

async function PatientActions() {
  const ctx = await requireWorkspacePage("/patients");
  if (
    ctx.tenant.status !== "active" ||
    !ctx.enabledModules.has("clinic") ||
    !ctx.permissions.has("clinic.patient.view") ||
    !ctx.permissions.has("clinic.patient.create")
  ) {
    return null;
  }
  return (
    <Button asChild size="sm">
      <Link href="/patients/new">
        <Plus aria-hidden />
        Register patient
      </Link>
    </Button>
  );
}

async function Patients({
  searchParams,
}: {
  searchParams: PageProps<"/patients">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/patients");
  if (!ctx.enabledModules.has("clinic") || !ctx.permissions.has("clinic.patient.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to patients.
      </p>
    );
  }
  const params = await searchParams;
  const parsed = listPatientsQuerySchema.safeParse({
    q: typeof params.q === "string" ? params.q : undefined,
    page: typeof params.page === "string" ? params.page : undefined,
  });
  const query = parsed.success ? parsed.data : listPatientsQuerySchema.parse({});
  const [result, timeZone] = await Promise.all([
    searchPatients(ctx.client, ctx.tenant.id, query),
    getBusinessTimeZone(ctx.client, ctx.tenant.id),
  ]);
  const today = todayIn(timeZone);
  const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone });
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));

  return (
    <div className="flex flex-col gap-4">
      {params.removed === "1" && (
        <p role="status" className="rounded-xl border bg-card p-3 text-sm">
          Registration removed. They are still a customer.
        </p>
      )}
      <form action="/patients" role="search" className="flex w-full max-w-md gap-2">
        <SearchInput
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="Patient number, name or phone"
          aria-label="Search patients"
        />
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
      <p className="text-sm text-muted-foreground">
        {result.total.toLocaleString("en-IN")}{" "}
        {query.q
          ? result.total === 1
            ? "match"
            : "matches"
          : result.total === 1
            ? "patient"
            : "patients"}
        {query.q && (
          <>
            {" "}
            for &ldquo;{query.q}&rdquo; ·{" "}
            <Link href="/patients" className="underline">
              Clear
            </Link>
          </>
        )}
      </p>
      {result.items.length === 0 ? (
        <EmptyState icon={Users}>
          {query.q
            ? "No patient matches. Check the spelling, or search by phone number."
            : "No patients yet. Register the first one, or register someone from their customer page."}
        </EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Number</TableHead>
              <TableHead scope="col">Name</TableHead>
              <TableHead scope="col" className="hidden sm:table-cell">
                Age and gender
              </TableHead>
              <TableHead scope="col">Phone</TableHead>
              <TableHead scope="col" className="hidden md:table-cell">
                Last visit
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.map((p) => (
              <TableRow key={p.customerId}>
                <TableCell className="font-mono text-xs whitespace-nowrap">
                  {p.patientNumber}
                </TableCell>
                <TableCell>
                  <Link href={`/patients/${p.customerId}`} className="font-medium hover:underline">
                    {p.fullName}
                  </Link>
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  {[describeAge(p.dob, today), p.gender && GENDER_LABELS[p.gender]]
                    .filter(Boolean)
                    .join(", ") || "—"}
                </TableCell>
                <TableCell className="whitespace-nowrap">{formatPhone(p.phone) || "—"}</TableCell>
                <TableCell className="hidden whitespace-nowrap md:table-cell">
                  {p.lastVisitAt ? date.format(new Date(p.lastVisitAt)) : "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pagination page={query.page} pages={pages} href={(page) => pageHref(query.q, page)} />
    </div>
  );
}

export default function PatientsPage(props: PageProps<"/patients">) {
  return (
    <PageContainer>
      <PageHeader
        title="Patients"
        actions={
          <Suspense>
            <PatientActions />
          </Suspense>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <Patients searchParams={props.searchParams} />
      </Suspense>
    </PageContainer>
  );
}
