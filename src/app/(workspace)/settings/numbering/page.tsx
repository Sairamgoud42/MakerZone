import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DOCUMENT_TYPES, DOCUMENT_TYPE_LABELS, documentTypeSchema } from "@/modules/core";
import { listDocumentNumbering } from "@/modules/core/server";

import { requireWorkspacePage } from "../../_lib/require-workspace";
import { SeriesRow } from "./series-row";

export const metadata: Metadata = { title: "Numbering" };

async function Numbering({
  searchParams,
}: {
  searchParams: PageProps<"/settings/numbering">["searchParams"];
}) {
  const ctx = await requireWorkspacePage("/settings/numbering");
  if (!ctx.permissions.has("business_admin.settings.view")) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        You don&apos;t have access to the numbering settings.
      </p>
    );
  }
  const params = await searchParams;
  const parsed = documentTypeSchema.safeParse(params.type);
  const docType = parsed.success ? parsed.data : "invoice";
  const branches = await listDocumentNumbering(ctx.client, ctx.tenant.id, docType);
  const canEdit =
    ctx.tenant.status === "active" &&
    ctx.membership.allBranches &&
    ctx.permissions.has("business_admin.settings.update");

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Document type" className="flex flex-wrap gap-2 text-sm">
        {DOCUMENT_TYPES.map((type) => (
          <Link
            key={type}
            href={type === "invoice" ? "/settings/numbering" : `/settings/numbering?type=${type}`}
            aria-current={type === docType ? "page" : undefined}
            className="rounded-full border px-3 py-1 aria-[current=page]:bg-muted aria-[current=page]:font-medium"
          >
            {DOCUMENT_TYPE_LABELS[type]}
          </Link>
        ))}
      </nav>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{DOCUMENT_TYPE_LABELS[docType]}</h2>
          </CardTitle>
          <CardDescription>
            GST allows up to 16 characters, and numbers must be unique for each GSTIN in a financial
            year ({branches[0]?.financialYear ?? "this year"} now). So every branch numbers with its
            own prefix, and numbers never skip.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {branches.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">No active branches.</p>
          ) : (
            <ul className="flex flex-col divide-y border-t">
              {branches.map((b) => (
                <SeriesRow key={b.branchId} branch={b} docType={docType} canEdit={canEdit} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function NumberingPage(props: PageProps<"/settings/numbering">) {
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-8">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Numbering</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Numbering searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
