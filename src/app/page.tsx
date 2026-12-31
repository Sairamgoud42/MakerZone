import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { LegalLinks } from "./legal/_components/legal-links";

/** Signed in: straight to the workspace. Signed out: a short welcome. */
async function Gate() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  if (data?.claims) redirect("/dashboard");

  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <p className="max-w-md text-lg text-muted-foreground">
        Appointments, customers, billing and reports for salons, clinics and service businesses.
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <Button asChild size="lg">
          <Link href="/signup">Create your business</Link>
        </Button>
        <Button asChild size="lg" variant="outline">
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="flex items-center justify-end px-6 py-4">
        <ThemeToggle />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 pb-24">
        <span
          aria-hidden
          className="flex size-14 items-center justify-center rounded-2xl bg-primary font-heading text-2xl font-semibold text-primary-foreground"
        >
          M
        </span>
        <h1 className="font-heading text-4xl font-semibold tracking-tight">MakerZone</h1>
        <Suspense fallback={null}>
          <Gate />
        </Suspense>
      </main>
      <footer className="px-6 py-4">
        <LegalLinks />
      </footer>
    </div>
  );
}
