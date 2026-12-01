/** Display helpers shared by the admin pages. */
export const dateTime = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
});
export const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });

/** "past_due" → "Past due". */
export function humanise(value: string | null | undefined): string {
  if (!value) return "—";
  const text = value.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
