import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
        <p role="status" className="rounded-lg border p-3 text-sm">
          Registration removed. They are still a customer.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form action="/patients" role="search" className="flex w-full max-w-md gap-2">
          <Input
            name="q"
            type="search"
            defaultValue={query.q ?? ""}
            placeholder="Patient number, name or phone"
            aria-label="Search patients"
          />
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        {ctx.tenant.status === "active" && ctx.permissions.has("clinic.patient.create") && (
          <Button asChild size="sm">
            <Link href="/patients/new">Register patient</Link>
          </Button>
        )}
      </div>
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
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          {query.q
            ? "No patient matches. Check the spelling, or search by phone number."
            : "No patients yet. Register the first one, or register someone from their customer page."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Number
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium sm:table-cell">
                  Age and gender
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Phone
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">
                  Last visit
                </th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((p) => (
                <tr key={p.customerId} className="border-t hover:bg-muted/30">
                  <td className="px-4 py-2 font-mono text-xs whitespace-nowrap">
                    {p.patientNumber}
                  </td>
                  <td className="px-4 py-2">
                    <Link
                      href={`/patients/${p.customerId}`}
                      className="font-medium hover:underline"
                    >
                      {p.fullName}
                    </Link>
                  </td>
                  <td className="hidden px-4 py-2 sm:table-cell">
                    {[describeAge(p.dob, today), p.gender && GENDER_LABELS[p.gender]]
                      .filter(Boolean)
                      .join(", ") || "—"}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">{formatPhone(p.phone) || "—"}</td>
                  <td className="hidden px-4 py-2 whitespace-nowrap md:table-cell">
                    {p.lastVisitAt ? date.format(new Date(p.lastVisitAt)) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-between text-sm">
          {query.page > 1 ? (
            <Link href={pageHref(query.q, query.page - 1)} className="underline">
              ← Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground">
            Page {query.page} of {pages}
          </span>
          {query.page < pages ? (
            <Link href={pageHref(query.q, query.page + 1)} className="underline">
              Next →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}

export default function PatientsPage(props: PageProps<"/patients">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Patients</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Patients searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
