/**
 * The Turnstile widget with Cloudflare's script mocked: it renders once the
 * script is ready, passes tokens on (undefined when they expire or fail), and
 * removes itself when unmounted.
 */
import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Turnstile } from "./turnstile";

// next/script: the script is "ready" straight away.
vi.mock("next/script", async () => {
  const { useEffect } = await import("react");
  function Script({ onReady }: { onReady?: () => void }) {
    useEffect(() => onReady?.(), [onReady]);
    return null;
  }
  return { default: Script };
});

type Options = {
  sitekey: string;
  action?: string;
  callback: (token: string) => void;
  "expired-callback": () => void;
  "error-callback": () => void;
};

afterEach(() => {
  delete window.turnstile;
});

describe("Turnstile", () => {
  it("renders the challenge and hands its tokens on", () => {
    let options: Options | undefined;
    const api = {
      render: vi.fn((_element: HTMLElement, o: Options) => {
        options = o;
        return "widget-1";
      }),
      remove: vi.fn(),
    };
    window.turnstile = api;
    const onToken = vi.fn();

    const { getByTestId, unmount } = render(
      <Turnstile siteKey="1x00000000000000000000AA" action="booking" onToken={onToken} />,
    );

    expect(api.render).toHaveBeenCalledTimes(1);
    expect(api.render.mock.calls[0]![0]).toBe(getByTestId("captcha"));
    expect(options).toMatchObject({ sitekey: "1x00000000000000000000AA", action: "booking" });

    act(() => options!.callback("token-1"));
    act(() => options!["expired-callback"]());
    act(() => options!["error-callback"]());
    expect(onToken.mock.calls).toEqual([["token-1"], [undefined], [undefined]]);

    unmount();
    expect(api.remove).toHaveBeenCalledWith("widget-1");
  });
});
