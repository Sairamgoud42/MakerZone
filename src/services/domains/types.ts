/** What a hosting provider says about a custom domain (Task 12.4). */

/** What to set at the DNS provider to point a domain at the hosting provider. */
export interface DomainRecords {
  /** A record values for a domain at the top of its zone (yourbusiness.com). */
  a: string[];
  /** CNAME target for a subdomain (book.yourbusiness.com). */
  cname: string | null;
  /** The domain at the top of the zone, e.g. yourbusiness.com for book.yourbusiness.com. */
  apex: string | null;
}

/** An extra DNS record the provider wants (the domain was used elsewhere there before). */
export interface ProviderChallenge {
  type: string;
  domain: string;
  value: string;
}

export interface DomainState {
  /** On the project. */
  attached: boolean;
  /** No challenge left: the provider will use it. */
  verified: boolean;
  challenges: ProviderChallenge[];
  /** DNS points at the provider and it can make a certificate. */
  configured: boolean;
  records: DomainRecords | null;
}

/** A refusal or failure to show the business's owner (plain words). */
export class DomainProviderError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DomainProviderError";
  }
}

/** The hosting provider that serves custom domains (Vercel; a local stand-in under next dev). */
export interface DomainProvider {
  readonly name: string;
  /** What to set to point the domain here; works before the domain is attached. */
  records(hostname: string): Promise<DomainRecords | null>;
  /** Adds the domain to the project. Already there: fine. Returns the provider's challenges. */
  attach(hostname: string): Promise<{ challenges: ProviderChallenge[] }>;
  state(hostname: string): Promise<DomainState>;
  /** Takes the domain off the project. Not there: fine. */
  detach(hostname: string): Promise<void>;
}
