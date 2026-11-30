// Signed-in email and sign-out buttons, or a sign-in link. Reads the session,
// so it must render inside <Suspense> (Cache Components).
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { signOutAllFormAction, signOutFormAction } from "../(auth)/actions";

export async function AccountStatus() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const email = data?.claims.email as string | undefined;

  if (!data?.claims) {
    return (
      <Button asChild variant="outline" size="sm">
        <Link href="/login">Sign in</Link>
      </Button>
    );
  }

  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="hidden text-muted-foreground sm:inline" data-testid="signed-in-as">
        {email}
      </span>
      <form action={signOutFormAction}>
        <Button type="submit" variant="outline" size="sm">
          Sign out
        </Button>
      </form>
      <form action={signOutAllFormAction}>
        <Button type="submit" variant="ghost" size="sm">
          Sign out everywhere
        </Button>
      </form>
    </div>
  );
}
