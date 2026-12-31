import {
  CONSENT_PURPOSE_LABEL,
  CONSENT_SOURCE_LABEL,
  type CustomerConsentHistory,
} from "@/modules/privacy";

/** How many changes are listed; the record keeps every one. */
const SHOWN = 10;

const when = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone }).format(
    new Date(iso),
  );

/**
 * The customer's consent record (Task 12.8, DPDP Act §6): whether they agreed
 * to offers and greetings, and every change to it or to a channel, newest
 * first, with how it was given or withdrawn and by whom.
 */
export function CustomerConsent({
  history,
  timeZone,
}: {
  history: CustomerConsentHistory;
  timeZone: string;
}) {
  const { marketing, events } = history;
  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="consent-record">
      <p>
        {CONSENT_PURPOSE_LABEL.marketing}:{" "}
        <span className="font-medium">{marketing.granted ? "agreed" : "not agreed"}</span>
        {marketing.granted && marketing.source && (
          <span className="text-muted-foreground">
            {" "}
            ({CONSENT_SOURCE_LABEL[marketing.source].toLowerCase()}
            {marketing.since ? `, ${when(marketing.since, timeZone)}` : ""})
          </span>
        )}
      </p>
      {events.length === 0 ? (
        <p className="text-muted-foreground">No changes recorded yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {events.slice(0, SHOWN).map((e, i) => (
            <li key={`${e.recordedAt}-${e.purpose}-${i}`} className="flex flex-col">
              <span>
                {CONSENT_PURPOSE_LABEL[e.purpose]}: {e.granted ? "agreed" : "withdrawn"}
              </span>
              <span className="text-xs text-muted-foreground">
                {when(e.recordedAt, timeZone)} · {CONSENT_SOURCE_LABEL[e.source]}
                {e.recordedBy ? ` (${e.recordedBy})` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      {events.length > SHOWN && (
        <p className="text-xs text-muted-foreground">
          And {events.length - SHOWN} earlier {events.length - SHOWN === 1 ? "change" : "changes"}.
          The full record is in the data export.
        </p>
      )}
    </div>
  );
}
