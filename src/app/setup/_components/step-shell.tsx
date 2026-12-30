import type { ReactNode } from "react";

import { CardSkeleton } from "@/components/shared/loading-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { wizardStepBySlug, type WizardStepSlug } from "@/modules/tenants";

/** One wizard step: its title, a short explanation and the step's form. */
export function StepShell({
  slug,
  description,
  children,
}: {
  slug: WizardStepSlug;
  description: ReactNode;
  children: ReactNode;
}) {
  const step = wizardStepBySlug(slug);
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-xl">{step?.title}</h1>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export function StepLoading() {
  return <CardSkeleton cards={1} />;
}
