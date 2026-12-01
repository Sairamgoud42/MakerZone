import { onboardingChecklist } from "@/modules/tenants";

import { requireSetupPage } from "../_lib/require-setup";
import { StepLink } from "./step-link";

/** All 10 steps with their status; wizard steps link to their page. */
export async function SetupSteps() {
  const { progress } = await requireSetupPage();
  const items = onboardingChecklist(progress);
  const done = items.filter((item) => item.status !== "todo").length;

  return (
    <nav aria-label="Setup steps" className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {done} of {items.length} steps finished
      </p>
      <ol className="flex flex-col gap-1">
        {items.map((item, index) => (
          <li key={item.key}>
            <StepLink item={item} number={index + 1} />
          </li>
        ))}
      </ol>
    </nav>
  );
}
