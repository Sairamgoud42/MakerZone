import { CircleHelp } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import type { HelpTopic } from "@/modules/support";

/**
 * Contextual help (Task 12.3): the help centre's articles and questions for
 * this page's topic, in a new tab so the work here stays as it is.
 */
export function HelpLink({ topic }: { topic: HelpTopic }) {
  return (
    <Button asChild variant="ghost" size="sm">
      <Link
        href={`/help/topics/${topic}`}
        target="_blank"
        rel="noopener"
        aria-label="Help with this page (opens in a new tab)"
      >
        <CircleHelp aria-hidden /> Help
      </Link>
    </Button>
  );
}
