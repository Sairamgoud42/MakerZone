"use client";

/**
 * Cloudflare Turnstile widget (the booking portal's CAPTCHA). Renders the
 * challenge and hands its token to `onToken` (undefined again when it expires
 * or fails). A token works once: change the `key` to get a fresh widget after
 * each attempt. The server checks the token (src/services/captcha); the CSP
 * allows Turnstile only when NEXT_PUBLIC_TURNSTILE_SITE_KEY is set.
 */
import Script from "next/script";
import { useEffect, useRef, useState } from "react";

interface TurnstileApi {
  render(
    element: HTMLElement,
    options: {
      sitekey: string;
      action?: string;
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export function Turnstile({
  siteKey,
  action,
  onToken,
}: {
  siteKey: string;
  /** Shown in Turnstile's analytics, e.g. "booking". */
  action?: string;
  onToken: (token: string | undefined) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    callback.current = onToken;
  }, [onToken]);

  useEffect(() => {
    const api = window.turnstile;
    if (!loaded || !api || !container.current) return;
    const id = api.render(container.current, {
      sitekey: siteKey,
      action,
      callback: (token) => callback.current(token),
      "expired-callback": () => callback.current(undefined),
      "error-callback": () => callback.current(undefined),
    });
    return () => api.remove(id);
  }, [loaded, siteKey, action]);

  return (
    <>
      {/* onReady also runs when the script is already on the page (a second widget). */}
      <Script src={SCRIPT_URL} strategy="afterInteractive" onReady={() => setLoaded(true)} />
      <div ref={container} data-testid="captcha" />
    </>
  );
}
