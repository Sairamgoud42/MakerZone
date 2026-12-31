import { cn } from "@/lib/utils";
import { brandingImagePath } from "@/modules/tenants";

export interface MarkedBusiness {
  slug: string;
  displayName: string;
  /** From the public site; null without a logo. */
  logoVersion: string | null;
}

/**
 * A business's logo (Task 12.5), or its first letter in its colour where it
 * has none. Shown beside or above its name, so the image needs no alt text.
 */
export function BusinessMark({
  business,
  large = false,
}: {
  business: MarkedBusiness;
  large?: boolean;
}) {
  if (business.logoVersion) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- served by /api/branding, already sized
      <img
        src={brandingImagePath(business.slug, "logo", business.logoVersion)}
        alt=""
        data-testid="business-logo"
        className={cn("shrink-0 object-contain", large ? "h-16 max-w-48" : "h-8 max-w-32")}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center bg-primary font-heading font-semibold text-primary-foreground",
        large ? "size-14 rounded-2xl text-2xl" : "size-7 rounded-lg text-sm",
      )}
    >
      {Array.from(business.displayName.trim())[0]?.toUpperCase()}
    </span>
  );
}
