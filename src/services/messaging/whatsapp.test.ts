import { describe, expect, it, vi } from "vitest";

import { MessagingProviderError } from "./types";
import { metaWhatsApp, whatsAppParameter } from "./whatsapp";

const message = {
  to: "+919876543210",
  template: "appointment_reminder",
  language: "en",
  parameters: ["Asha", "Glow Salon", "Monday, 4 January 2027"],
  text: "Hi Asha, …",
};

const metaError = (code: number, status: number, details?: string) =>
  Response.json(
    {
      error: {
        message: "(#100) Invalid parameter",
        type: "OAuthException",
        code,
        ...(details ? { error_data: { messaging_product: "whatsapp", details } } : {}),
        fbtrace_id: "AbCdEf",
      },
    },
    { status },
  );

function provider(response: Response | Error) {
  const fetchMock = vi.fn<typeof fetch>(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  const whatsapp = metaWhatsApp({
    accessToken: "EAAG-access-token",
    phoneNumberId: "106540352242922",
    fetch: fetchMock,
  });
  return { whatsapp, fetchMock };
}

async function failure(promise: Promise<unknown>): Promise<MessagingProviderError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(MessagingProviderError);
  return err as MessagingProviderError;
}

describe("metaWhatsApp", () => {
  it("sends the approved template from the platform's number, with the parameters in order", async () => {
    const { whatsapp, fetchMock } = provider(
      Response.json({
        messaging_product: "whatsapp",
        contacts: [{ input: "+919876543210", wa_id: "919876543210" }],
        messages: [{ id: "wamid.HBgLOTE5ODc2NTQzMjEw", message_status: "accepted" }],
      }),
    );

    await expect(whatsapp.send(message)).resolves.toEqual({ id: "wamid.HBgLOTE5ODc2NTQzMjEw" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v25.0/106540352242922/messages");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer EAAG-access-token");
    expect(JSON.parse(String(init?.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+919876543210",
      type: "template",
      template: {
        name: "appointment_reminder",
        language: { code: "en" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "Asha" },
              { type: "text", text: "Glow Salon" },
              { type: "text", text: "Monday, 4 January 2027" },
            ],
          },
        ],
      },
    });
  });

  it("sends a template without variables without components", async () => {
    const { whatsapp, fetchMock } = provider(Response.json({ messages: [{ id: "wamid.1" }] }));
    await whatsapp.send({ ...message, parameters: [] });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).template).toEqual({
      name: "appointment_reminder",
      language: { code: "en" },
    });
  });

  it("gives up on what the message got wrong, with Meta's details", async () => {
    const err = await failure(
      provider(
        metaError(132001, 400, "template name does not exist in the translation"),
      ).whatsapp.send(message),
    );
    expect(err).toMatchObject({
      provider: "meta",
      status: 400,
      code: "132001",
      message: "template name does not exist in the translation",
      permanent: true,
    });
  });

  it("retries throttling, outages and token problems, even as 400s", async () => {
    for (const [code, status] of [
      [130429, 400],
      [131056, 400],
      [131000, 500],
      [190, 401],
      [4, 400],
    ]) {
      const err = await failure(provider(metaError(code, status)).whatsapp.send(message));
      expect(err).toMatchObject({ code: String(code), permanent: false });
    }
    const unreachable = await failure(
      provider(new TypeError("fetch failed")).whatsapp.send(message),
    );
    expect(unreachable).toMatchObject({ status: 0, permanent: false });
  });
});

describe("whatsAppParameter", () => {
  it("makes values Meta accepts: one line, no long runs of spaces, never empty", () => {
    expect(whatsAppParameter("Cut,\nColour\tand  style")).toBe("Cut, Colour and  style");
    expect(whatsAppParameter("a      b")).toBe("a   b");
    expect(whatsAppParameter("  ")).toBe("-");
    expect(whatsAppParameter("")).toBe("-");
  });
});
